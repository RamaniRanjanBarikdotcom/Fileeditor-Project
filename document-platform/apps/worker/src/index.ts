import { createReadStream } from 'node:fs';
import { Worker, Job, UnrecoverableError, DelayedError } from 'bullmq';
import { PrismaClient, JobStatus, FileStatus, ReservationStatus } from '@prisma/client';
import { StorageClient, createStorageConfig } from '@docconv/storage';
import { observeJob, updateLogContext, workerLogger as logger } from '@docconv/logging';
import { GotenbergAdapter } from './adapters/gotenberg';
import { PandocAdapter } from './adapters/pandoc';
import { SheetJSAdapter } from './adapters/sheetjs';
import { ImagePdfAdapter } from './adapters/image-pdf';
import { PdfExtractorAdapter } from './adapters/pdf-extractor';
import { PdfOpsAdapter, UserFacingConversionError } from './adapters/pdf-ops';
import { WebContentAdapter, withPageBase } from './adapters/web-content';
import { commerceQueueIds, startCommerceWorkers } from './commerce/worker';
import { startScraperWorker } from './scraper/worker';
import { startStorefrontWorker } from './storefront-worker';
import { styleMarkdownHtml } from './markdown-document';
import {
  CONVERSION_PROGRESS_CHANNEL,
  storefrontScrapingEnabled,
  featureEnabled,
  productionSecretErrors,
  urlDownloadLimit,
  MIME_TYPES,
  ConversionEngine,
  InputFormat,
  OutputFormat,
  ErrorCode,
  normalizeConversionOptions,
  ServerPdfOperation,
  SERVER_PDF_OPERATIONS,
} from '@docconv/shared-types';
import { isTextOutput, spoolValidatedText, streamToValidatedBuffer } from './output-validator';
import IORedis from 'ioredis';
import { addAbortSignal, Readable } from 'stream';
import { conversionTimeoutMs } from './child-process';
import { claimConversion, conversionOutputKey, transitionConversion } from './job-state';
import { startJobRecovery } from './job-recovery';
import { text } from 'stream/consumers';
import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import * as os from 'os';
import { spawnSync } from 'child_process';
import { UrlSecurityError } from '@docconv/url-security';

// Turborepo runs this package with apps/worker as cwd. Resolve from __dirname
// so both src (ts-node) and dist builds find the repository-level .env.
loadEnv({ path: resolve(__dirname, '../../../.env') });
if (process.env.REDIS_ENABLED === 'false') {
  throw new Error('The conversion worker requires REDIS_ENABLED=true.');
}
const startupErrors = productionSecretErrors(process.env);
if (startupErrors.length) throw new Error(startupErrors.join('\n'));

const prisma = new PrismaClient();
const storage = new StorageClient(
  createStorageConfig(process.env as Record<string, string | undefined>),
);

const gotenberg = new GotenbergAdapter(process.env.GOTENBERG_URL || 'http://localhost:3000');
const pandoc = new PandocAdapter();
const sheetjs = new SheetJSAdapter();
const imagePdf = new ImagePdfAdapter();
const pdfExtractor = new PdfExtractorAdapter();
const pdfOps = new PdfOpsAdapter(gotenberg);
const webContent = new WebContentAdapter();
const redis = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});

logger.info('Starting conversion worker...');

import { startWorkerHealth } from './worker-health';
import { QUEUE_NAMES, queueConfiguration, queueFairnessEnabled, runTenantQueueJob, selectWorkerQueues } from '@docconv/shared-types';

const processJob = async (job: Job, queueKey: string) => {
  const { conversionId: jobId } = job.data;
  const processingStartedAt = Date.now();
  logger.info({ jobId }, 'Processing job');

  // 1. Fetch Job from DB
  const conversionJob = await prisma.conversionJob.findUnique({
    where: { id: jobId },
    include: { sourceFile: true },
  });

  if (conversionJob) updateLogContext({ orgId: conversionJob.organizationId });
  const startedAt = new Date(processingStartedAt);
  const awaitingDebit = conversionJob && conversionJob.platformCreditCost > 0 && !conversionJob.platformCreditChargedAt;
  if (!conversionJob || awaitingDebit || !await claimConversion(prisma, jobId, conversionJob.attemptCount, startedAt)) {
    logger.info({ jobId, status: conversionJob?.status }, 'Skipping unclaimed conversion delivery');
    return { skipped: true };
  }
  const publishProgress = () => { void redis.publish(CONVERSION_PROGRESS_CHANNEL, jobId).catch(() => undefined); };
  publishProgress();
  const owner = { id: jobId, startedAt, attemptCount: conversionJob.attemptCount + 1 };
  let uncommittedOutput: string | undefined;
  let outputSpool: Awaited<ReturnType<typeof spoolValidatedText>> | undefined;

  const cancellationKey = `conversion:cancel:${jobId}`;
  // Out-of-band password for Protect/Unlock (see ConversionsService).
  const secretKey = `conversion:secret:${jobId}`;
  const cancellationController = new AbortController();
  const deadline = AbortSignal.timeout(queueConfiguration(queueKey, process.env, conversionTimeoutMs(process.env, conversionJob.sourceFormat)).timeoutMs);
  const conversionSignal = AbortSignal.any([cancellationController.signal, deadline]);
  let checkingCancellation = false;
  const checkCancellation = async () => {
    if (checkingCancellation || cancellationController.signal.aborted) return;
    checkingCancellation = true;
    try {
      if ((await redis.exists(cancellationKey)) > 0) cancellationController.abort();
    } catch (err) {
      logger.warn({ jobId, err }, 'Conversion cancellation check failed');
    } finally {
      checkingCancellation = false;
    }
  };
  const cancellationInterval = setInterval(() => void checkCancellation(), 500);
  cancellationInterval.unref();

  try {
    conversionSignal.throwIfAborted();

    // 3. Download the original file stream
    const fileStream = addAbortSignal(
      conversionSignal,
      await storage.download('inputs', conversionJob.sourceFile.storageKey, conversionSignal),
    );

    await prisma.conversionJob.updateMany({
      where: { ...owner, status: JobStatus.PROCESSING },
      data: { progress: 30 },
    });
    publishProgress();

    // 4. Determine engine and run conversion
    let outputStream: Readable;
    const engine = conversionJob.engine as ConversionEngine;
    const sourceFmt = conversionJob.sourceFormat as InputFormat;
    const targetFmt = conversionJob.targetFormat as OutputFormat;
    const options = normalizeConversionOptions(conversionJob.settingsJson);

    logger.info({ jobId, engine, sourceFmt, targetFmt }, 'Routing conversion');

    // Normalize format aliases (md -> markdown, htm -> html, etc.)
    const normalizeFormat = (fmt: string): string => {
      const f = fmt.toLowerCase();
      if (f === 'md') return 'markdown';
      if (f === 'htm') return 'html';
      if (f === 'text') return 'txt';
      return f;
    };
    const sFmt = normalizeFormat(sourceFmt.toLowerCase());
    const tFmt = normalizeFormat(targetFmt.toLowerCase());

    if (engine === ConversionEngine.CHROMIUM) {
      if (sFmt === 'url') {
        // Read URL string from storage
        const rawUrl = (await text(fileStream)).trim();
        const maxBytes = urlDownloadLimit(conversionJob.settingsJson, process.env);
        const onBlocked = (details: { hostname: string; address: string }) => {
          logger.warn({ jobId, ...details }, 'Blocked outbound URL destination');
        };
        logger.info({ jobId }, 'Rendering URL with Chromium');
        if (tFmt === 'pdf') {
          const page = await webContent.fetchHtml(rawUrl, maxBytes, conversionSignal, onBlocked);
          outputStream = await gotenberg.convertHtmlToPdf(
            Readable.from(Buffer.from(withPageBase(page.html, page.url))),
            'index.html',
            options,
            conversionSignal,
            'webpage',
          );
        } else {
          outputStream = await webContent.convert(
            rawUrl, tFmt, maxBytes, conversionSignal, onBlocked,
          );
        }
      } else if (sFmt === 'markdown' || sFmt === 'txt') {
        // Pandoc: Markdown/Text -> HTML -> Chromium (much better PDF quality)
        const pandocFmt = sFmt === 'markdown' ? 'markdown' : 'plain';
        const htmlStream = await pandoc.convert(
          fileStream,
          pandocFmt,
          'html',
          conversionSignal,
        );
        const html = await text(htmlStream);
        outputStream = await gotenberg.convertHtmlToPdf(
          Readable.from(Buffer.from(styleMarkdownHtml(html), 'utf8')),
          'index.html',
          options,
          conversionSignal,
        );
      } else {
        // HTML, HTM -> Chromium PDF
        outputStream = await gotenberg.convertHtmlToPdf(
          fileStream,
          conversionJob.sourceFile.originalFilename,
          options,
          conversionSignal,
        );
      }
    } else if (engine === ConversionEngine.LIBREOFFICE) {
      outputStream = await gotenberg.convertOfficeToPdf(
        fileStream,
        conversionJob.sourceFile.originalFilename,
        conversionSignal,
      );
    } else if (
      engine === ConversionEngine.PANDOC ||
      engine === ConversionEngine.DOCX_GENERATOR ||
      engine === ConversionEngine.MAMMOTH
    ) {
      // Map format aliases for pandoc (md → markdown, txt → plain, etc.)
      const pandocSrcFmt =
        sFmt === 'markdown'
          ? 'markdown'
          : sFmt === 'txt'
            ? 'plain'
            : sFmt === 'html'
              ? 'html'
              : sFmt === 'docx'
                ? 'docx'
                : sFmt;
      const pandocTgtFmt =
        tFmt === 'markdown'
          ? 'markdown'
          : tFmt === 'txt'
            ? 'plain'
            : tFmt === 'html'
              ? 'html'
              : tFmt === 'docx'
                ? 'docx'
                : tFmt;
      outputStream = await pandoc.convert(
        fileStream,
        pandocSrcFmt,
        pandocTgtFmt,
        conversionSignal,
      );
    } else if (engine === ConversionEngine.SHEETJS) {
      outputStream = await sheetjs.convert(fileStream, sFmt, tFmt);
    } else if (engine === ConversionEngine.PDF_LIB && tFmt === 'pdf') {
      outputStream = await imagePdf.convert(fileStream, sFmt, options);
    } else if (engine === ConversionEngine.PDF_EXTRACTOR) {
      outputStream = await pdfExtractor.convert(
        fileStream,
        tFmt,
        options,
        conversionSignal,
      );
    } else if (engine === ConversionEngine.PDF_OPS) {
      if (!options.pdfOperation) throw new Error('Unsupported PDF operation job without an operation.');
      const rawSecret = await redis.get(secretKey);
      if (!rawSecret && 'secret' in SERVER_PDF_OPERATIONS[options.pdfOperation]) {
        // The password is held for 30 minutes only and is never persisted.
        throw new UserFacingConversionError('The password has expired. Please run the tool again.');
      }
      outputStream = await pdfOps.convert(
        fileStream,
        options.pdfOperation,
        options.operationOptions ?? {},
        rawSecret ? (JSON.parse(rawSecret) as { password?: string }) : null,
        conversionSignal,
      );
    } else {
      throw new Error(`Unsupported engine: ${engine} for ${sFmt} -> ${tFmt}`);
    }

    if (!await transitionConversion(prisma, owner, 'OUTPUT_VALIDATION', { progress: 70 })) {
      outputStream.destroy();
      return { skipped: true };
    }

    publishProgress();

    const boundedOutput = addAbortSignal(conversionSignal, outputStream);
    let outputBuffer: Buffer | undefined;
    let outputSize: number;
    if (process.env.FEATURE_STREAM_TEXT_OUTPUT === 'true' && isTextOutput(targetFmt)) {
      outputSpool = await spoolValidatedText(boundedOutput, undefined, conversionSignal);
      outputSize = outputSpool.sizeBytes;
    } else {
      outputBuffer = await streamToValidatedBuffer(boundedOutput, targetFmt, undefined, conversionSignal);
      outputSize = outputBuffer.length;
    }
    await checkCancellation();
    conversionSignal.throwIfAborted();

    // 5. Upload the validated output before creating its database record.
    const outputExtension = targetFmt === 'markdown' ? 'md' : targetFmt;
    const operationSuffix = options.pdfOperation ? OPERATION_FILENAME_SUFFIX[options.pdfOperation] : '';
    const outputFilename =
      conversionJob.sourceFile.originalFilename.replace(/\.[^/.]+$/, '') +
      (operationSuffix ? `-${operationSuffix}` : '') +
      '.' +
      outputExtension;
    const mimeType = MIME_TYPES[targetFmt] || 'application/octet-stream';
    const outputKey = conversionOutputKey({ ...conversionJob, attemptCount: owner.attemptCount });
    uncommittedOutput = outputKey;
    const outputBody = outputSpool ? addAbortSignal(conversionSignal, createReadStream(outputSpool.filename)) : outputBuffer!;
    await storage.upload('outputs', outputKey, outputBody, mimeType, undefined, conversionSignal);
    conversionSignal.throwIfAborted();

    // The output row, terminal state, quota and usage become visible together.
    const completed = await prisma.$transaction(async (tx) => {
      const completedAt = new Date();
      if (!await transitionConversion(tx, owner, 'COMPLETED', { completedAt, progress: 100 })) {
        return false;
      }
      // The transition locks the job while ownership and output are settled.
      const currentOwner = await tx.conversionJob.findUniqueOrThrow({
        where: { id: jobId },
        select: { organizationId: true, userId: true },
      });
      const outputFile = await tx.storedFile.create({
        data: {
          ...currentOwner,
          originalFilename: outputFilename,
          storageKey: outputKey,
          extension: outputExtension,
          mimeType,
          sizeBytes: outputSize,
          status: FileStatus.READY,
          expiresAt: new Date(
            Date.now() + Math.min(600, Math.max(60, Number(process.env.TEMP_FILE_MAX_TTL_SECONDS || 600))) * 1000,
          ),
        },
      });
      await tx.conversionJob.update({ where: { id: jobId }, data: { outputFileId: outputFile.id } });
      const reservation = await tx.quotaReservation.findFirst({
        where: { conversionJobId: jobId },
        select: { unitsReserved: true },
      });
      await tx.quotaReservation.updateMany({
        where: { conversionJobId: jobId, status: ReservationStatus.RESERVED },
        data: { status: ReservationStatus.SETTLED, settledAt: completedAt },
      });
      await tx.conversionEvent.create({
        data: {
          conversionJobId: jobId,
          eventType: 'CONVERSION_COMPLETED',
          message: 'Conversion completed successfully and quota settled.',
        },
      });
      await tx.usageRecord.upsert({
        where: { conversionJobId: jobId },
        update: {
          outputBytes: outputSize,
          processingMs: Date.now() - processingStartedAt,
          units: reservation?.unitsReserved || 1,
        },
        create: {
          ...currentOwner,
          conversionJobId: jobId,
          operation:
            options.pdfOperation ?? `${conversionJob.sourceFormat}.to.${conversionJob.targetFormat}`,
          inputBytes: conversionJob.sourceFile.sizeBytes,
          outputBytes: outputSize,
          processingMs: Date.now() - processingStartedAt,
          units: reservation?.unitsReserved || 1,
        },
      });
      return true;
    });
    if (!completed) return { skipped: true };
    uncommittedOutput = undefined;
    publishProgress();

    await redis.del(secretKey).catch(() => undefined);
    logger.info({ jobId }, 'Job completed successfully');
    return { success: true, outputKey };
  } catch (error: any) {
    logger.error({ jobId, err: error }, 'Job failed');

    const current = await prisma.conversionJob.findUnique({ where: { id: jobId }, select: { status: true } });
    if (current?.status === JobStatus.CANCELLED) return { success: false, cancelled: true };
    // Errors written for customers (wrong password, nothing to redact, ...)
    // are shown verbatim and never retried.
    const userMessage = error instanceof UserFacingConversionError ? error.message : null;
    const errorCode = deadline.aborted ? ErrorCode.CONVERSION_TIMEOUT
      : userMessage ? ErrorCode.VALIDATION_ERROR : classifyError(error);
    const failureMessage = userMessage ?? safeErrorMessage(errorCode, error);

    // Only the final BullMQ attempt may publish a terminal FAILED state and
    // release quota. Earlier attempts return the job to QUEUED so clients keep
    // waiting instead of reporting a failure that a retry may still recover.
    const retriable = !userMessage && RETRIABLE_ERROR_CODES.has(errorCode);
    const maxAttempts = Math.max(1, Number(job.opts.attempts || 1));
    const willRetry = retriable && job.attemptsMade + 1 < maxAttempts;
    const outcome = await prisma.$transaction(async (tx) => {
      const status = willRetry ? 'QUEUED' : 'FAILED';
      const changed = await transitionConversion(tx, owner, status, willRetry
        ? { progress: 0, queuedAt: new Date(), startedAt: null }
        : { completedAt: new Date(), errorCode, errorMessage: failureMessage });
      if (!changed) return false;
      if (!willRetry) {
        await tx.quotaReservation.updateMany({
          where: { conversionJobId: jobId, status: ReservationStatus.RESERVED },
          data: { status: ReservationStatus.RELEASED, settledAt: new Date() },
        });
      }
      await tx.conversionEvent.create({
        data: {
          conversionJobId: jobId,
          eventType: willRetry ? 'CONVERSION_RETRYING' : 'CONVERSION_FAILED',
          message: failureMessage,
          metadataJson: { errorCode, attempt: job.attemptsMade + 1, maxAttempts },
        },
      });
      return true;
    });
    if (!outcome) return { skipped: true };
    publishProgress();
    if (!willRetry) await redis.del(secretKey).catch(() => undefined);
    if (willRetry) throw error;

    // Deterministic failures (unsupported input, invalid output, encrypted
    // files) cannot succeed on retry, so stop BullMQ from re-running them.
    throw new UnrecoverableError(failureMessage);
  } finally {
    clearInterval(cancellationInterval);
    await outputSpool?.dispose().catch((err) => logger.warn({ err, jobId }, 'Could not remove the conversion output spool'));
    if (uncommittedOutput) {
      const record = await prisma.conversionJob.findUnique({
        where: { id: jobId },
        select: { outputFile: { select: { storageKey: true } } },
      }).catch(() => undefined);
      if (record && record.outputFile?.storageKey !== uncommittedOutput) {
        await storage.delete('outputs', uncommittedOutput).catch(() => undefined);
      }
    }
    await redis.del(cancellationKey).catch(() => undefined);
  }
};

const OPERATION_FILENAME_SUFFIX: Record<ServerPdfOperation, string> = {
  'pdf.compress': 'compressed',
  'pdf.protect': 'protected',
  'pdf.unlock': 'unlocked',
  'pdf.repair': 'repaired',
  'pdf.grayscale': 'grayscale',
  'pdf.ocrSearchable': 'searchable',
  'pdf.redact': 'redacted',
  'pdf.extractImages': 'images',
  'pdf.toExcel': '',
  'pdf.toPptx': '',
  'pdf.toPdfA': 'pdfa',
};

const RETRIABLE_ERROR_CODES = new Set<ErrorCode>([
  ErrorCode.CONVERSION_TIMEOUT,
  ErrorCode.ENGINE_UNAVAILABLE,
  ErrorCode.CONVERSION_ENGINE_FAILURE,
]);

function classifyError(error: unknown): ErrorCode {
  if (error instanceof UrlSecurityError && error.code === 'RESPONSE_TOO_LARGE') return ErrorCode.FILE_TOO_LARGE;
  if (error instanceof UrlSecurityError && error.code !== 'REQUEST_TIMEOUT') {
    return ErrorCode.VALIDATION_ERROR;
  }
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message.includes('no readable text')) return ErrorCode.NO_TEXT_FOUND;
  if (message.includes('timeout') || message.includes('timed out')) return ErrorCode.CONVERSION_TIMEOUT;
  if (message.includes('password') || message.includes('encrypted')) return ErrorCode.PASSWORD_PROTECTED_FILE;
  if (message.includes('valid pdf') || message.includes('cannot be parsed') || message.includes('valid docx') || message.includes('valid xlsx')) return ErrorCode.OUTPUT_VALIDATION_FAILED;
  if (message.includes('connect') || message.includes('econnrefused') || message.includes('not found')) return ErrorCode.ENGINE_UNAVAILABLE;
  if (message.includes('unsupported')) return ErrorCode.UNSUPPORTED_CONVERSION;
  return ErrorCode.CONVERSION_ENGINE_FAILURE;
}

function safeErrorMessage(code: ErrorCode, error: unknown): string {
  if (error instanceof UrlSecurityError) return error.message;
  const messages: Record<string, string> = {
    [ErrorCode.CONVERSION_TIMEOUT]: 'The conversion took too long. Try a smaller file or simpler page.',
    [ErrorCode.PASSWORD_PROTECTED_FILE]: 'This PDF is password-protected. Remove the password with Unlock PDF, then try again.',
    [ErrorCode.NO_TEXT_FOUND]:
      'No readable text was found in this PDF. Check that the scan is sharp and the text is printed, not handwritten.',
    [ErrorCode.OUTPUT_VALIDATION_FAILED]: 'The converter created an unusable file, so it was rejected.',
    [ErrorCode.ENGINE_UNAVAILABLE]: 'The required conversion engine is currently unavailable.',
    [ErrorCode.UNSUPPORTED_CONVERSION]: 'This input and output combination is not supported.',
    [ErrorCode.CONVERSION_ENGINE_FAILURE]: 'The conversion engine could not process this file.',
  };
  logger.debug({ code, originalError: error instanceof Error ? error.message : String(error) }, 'Mapped worker error');
  return messages[code] || 'The conversion could not be completed.';
}

const documentQueues = Object.values(QUEUE_NAMES);
const selectedQueues = selectWorkerQueues([
  ...documentQueues.map((key) => queueConfiguration(key).id),
  'blog:scrape-storefront',
  'scraper:crawl',
  ...commerceQueueIds,
], process.env.WORKER_QUEUES);
const enabledDocumentQueues = featureEnabled(process.env.FEATURE_DOCS ?? process.env.FEATURE_PUBLIC_TOOLS ?? 'true')
  ? documentQueues.filter((key) => selectedQueues.includes(queueConfiguration(key).id))
  : [];
const enabledStorefront = selectedQueues.includes('blog:scrape-storefront') && storefrontScrapingEnabled(process.env);
const enabledScraper = selectedQueues.includes('scraper:crawl') && featureEnabled(process.env.FEATURE_SCRAPER);
const enabledCommerce = featureEnabled(process.env.FEATURE_COMMERCE)
  ? commerceQueueIds.filter((id) => selectedQueues.includes(id)) : [];
if (!enabledDocumentQueues.length && !enabledStorefront && !enabledScraper && !enabledCommerce.length) throw new Error('WORKER_QUEUES selects no enabled worker queues.');
logger.info({
  queues: [...enabledDocumentQueues.map((key) => queueConfiguration(key).id), ...(enabledStorefront ? ['blog:scrape-storefront'] : []), ...(enabledScraper ? ['scraper:crawl'] : []), ...enabledCommerce],
}, 'Worker assignments registered');

const workers = enabledDocumentQueues.map((queueName) => {
  const spec = queueConfiguration(queueName);
  const worker = new Worker(spec.name, (job, token) => observeJob(() => redis, 'docs', job.data.conversionId, null, async () => {
    if (!queueFairnessEnabled()) return processJob(job, queueName);
    const record = await prisma.conversionJob.findUnique({
      where: { id: job.data.conversionId }, select: { organizationId: true, sourceFormat: true },
    });
    if (!record) return { skipped: true };
    const timeout = queueConfiguration(queueName, process.env, conversionTimeoutMs(process.env, record.sourceFormat)).timeoutMs;
    return runTenantQueueJob(redis, spec.id, record.organizationId, timeout, async (until) => {
      await job.moveToDelayed(until, token);
      throw new DelayedError();
    }, () => processJob(job, queueName));
  }), { connection: redis, prefix: spec.prefix, concurrency: spec.concurrency });
  worker.on('failed', (job, err) => {
    logger.error({ queueName, jobId: job?.id, err }, 'Worker reported job failure');
  });
  return worker;
});


if (enabledStorefront) {
  const storefront = startStorefrontWorker(redis);
  storefront.on('error', (err) => logger.error({ err }, 'Storefront worker error'));
  workers.push(storefront);
}

const scraper = enabledScraper ? startScraperWorker(redis) : undefined;
const commerce = enabledCommerce.length ? startCommerceWorkers(redis, enabledCommerce) : undefined;

const stopRecovery = startJobRecovery(prisma, redis, storage, enabledDocumentQueues);

const HEARTBEAT_KEY = `worker:${enabledDocumentQueues.length ? 'heartbeat' : 'role-heartbeat'}:${os.hostname()}:${process.pid}`;

const requiredEngineCommands: Record<string, { command: string; args: string[] }> = {
  pdftoppm: { command: 'pdftoppm', args: ['-v'] },
  pdftotext: { command: 'pdftotext', args: ['-v'] },
  tesseract: { command: 'tesseract', args: ['--version'] },
  pandoc: { command: 'pandoc', args: ['--version'] },
  libreoffice: { command: 'libreoffice', args: ['--version'] },
  pdf2docx: { command: process.env.PDF2DOCX_BIN || 'pdf2docx', args: ['--help'] },
  fontconfig: { command: 'fc-match', args: ['--version'] },
};

const engineCapabilities = Object.fromEntries(
  (enabledDocumentQueues.length ? Object.entries(requiredEngineCommands) : []).map(([name, spec]) => {
    const result = spawnSync(spec.command, spec.args, { stdio: 'ignore', timeout: 5000 });
    return [name, result.status === 0];
  }),
);

const unavailableEngines = Object.entries(engineCapabilities)
  .filter(([, available]) => !available)
  .map(([name]) => name);

if (unavailableEngines.length > 0) {
  logger.error({ unavailableEngines }, 'Worker is missing required conversion engines');
}

const workerHealth = startWorkerHealth(async () =>
  (workers.length > 0 || !!scraper || !!commerce) && workers.every((worker) => worker.isRunning()) &&
  (!scraper || scraper.worker.isRunning()) &&
  (!commerce || commerce.workers.every((worker) => worker.isRunning())) &&
  (!enabledDocumentQueues.length || process.env.PROCESSING_NATIVE_ENABLED !== 'true' || !unavailableEngines.length) &&
  await redis.ping() === 'PONG');
const sendHeartbeat = async () => {
  try {
    await redis.set(
      HEARTBEAT_KEY,
      JSON.stringify({ timestamp: Date.now(), engines: engineCapabilities }),
      'EX',
      30,
    );
  } catch (err: any) {
    logger.warn({ err: err?.message }, 'Failed to record worker heartbeat in Redis');
  }
};
sendHeartbeat();
const heartbeatInterval = setInterval(sendHeartbeat, 10_000);
heartbeatInterval.unref();

const shutdown = async () => {
  logger.info('Shutting down workers...');
  clearInterval(heartbeatInterval);
  workerHealth?.close();
  await stopRecovery();
  await scraper?.close();
  await commerce?.close();
  await Promise.all(workers.map((w) => w.close()));
  await redis.del(HEARTBEAT_KEY).catch(() => undefined);
  await redis.quit().catch(() => undefined);
  await prisma.$disconnect();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
