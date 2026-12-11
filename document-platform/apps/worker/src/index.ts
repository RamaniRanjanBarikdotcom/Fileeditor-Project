import { Worker, Job, UnrecoverableError } from 'bullmq';
import { PrismaClient, JobStatus, FileStatus, ReservationStatus } from '@prisma/client';
import { StorageClient, createStorageConfig } from '@docconv/storage';
import { workerLogger as logger } from '@docconv/logging';
import { GotenbergAdapter } from './adapters/gotenberg';
import { PandocAdapter } from './adapters/pandoc';
import { SheetJSAdapter } from './adapters/sheetjs';
import { ImagePdfAdapter } from './adapters/image-pdf';
import { PdfExtractorAdapter } from './adapters/pdf-extractor';
import { PdfOpsAdapter, UserFacingConversionError } from './adapters/pdf-ops';
import { WebContentAdapter, withPageBase } from './adapters/web-content';
import { startStorefrontWorker } from './storefront-worker';
import { styleMarkdownHtml } from './markdown-document';
import {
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
import { streamToValidatedBuffer } from './output-validator';
import IORedis from 'ioredis';
import { addAbortSignal, Readable } from 'stream';
import { conversionTimeoutMs } from './child-process';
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

import { QUEUE_NAMES } from '@docconv/shared-types';

const processJob = async (job: Job) => {
  const { conversionId: jobId } = job.data;
  const processingStartedAt = Date.now();
  logger.info({ jobId }, 'Processing job');

  // 1. Fetch Job from DB
  const conversionJob = await prisma.conversionJob.findUnique({
    where: { id: jobId },
    include: { sourceFile: true },
  });

  if (!conversionJob || !conversionJob.sourceFile) {
    throw new Error(`Job ${jobId} or associated file not found in DB`);
  }

  if (conversionJob.status === JobStatus.CANCELLED || conversionJob.status === JobStatus.COMPLETED) {
    logger.info({ jobId, status: conversionJob.status }, 'Skipping terminal conversion job');
    return { success: conversionJob.status === JobStatus.COMPLETED, cancelled: conversionJob.status === JobStatus.CANCELLED };
  }

  const cancellationKey = `conversion:cancel:${jobId}`;
  // Out-of-band password for Protect/Unlock (see ConversionsService).
  const secretKey = `conversion:secret:${jobId}`;
  const cancellationController = new AbortController();
  const deadline = AbortSignal.timeout(conversionTimeoutMs(process.env, conversionJob.sourceFormat));
  const conversionSignal = AbortSignal.any([cancellationController.signal, deadline]);
  let checkingCancellation = false;
  const checkCancellation = async () => {
    if (checkingCancellation || cancellationController.signal.aborted) return;
    checkingCancellation = true;
    try {
      if ((await redis.exists(cancellationKey)) > 0) cancellationController.abort();
    } finally {
      checkingCancellation = false;
    }
  };
  await checkCancellation();
  if (cancellationController.signal.aborted) return { success: false, cancelled: true };
  const cancellationInterval = setInterval(() => void checkCancellation(), 500);
  cancellationInterval.unref();

  try {
    // 2. Update status to PROCESSING
    await prisma.conversionJob.update({
      where: { id: jobId },
      data: {
        status: JobStatus.PROCESSING,
        startedAt: new Date(),
        progress: 10,
        attemptCount: { increment: 1 },
      },
    });

    // 3. Download the original file stream
    const fileStream = addAbortSignal(
      conversionSignal,
      await storage.download('inputs', conversionJob.sourceFile.storageKey, conversionSignal),
    );

    await prisma.conversionJob.update({
      where: { id: jobId },
      data: { progress: 30 },
    });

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

    const latest = await prisma.conversionJob.findUnique({ where: { id: jobId }, select: { status: true } });
    if (latest?.status === JobStatus.CANCELLED) {
      logger.info({ jobId }, 'Discarding output for cancelled job');
      return { success: false, cancelled: true };
    }

    await prisma.conversionJob.update({
      where: { id: jobId },
      data: { status: JobStatus.OUTPUT_VALIDATION, progress: 70 },
    });

    // Buffer with a hard limit so the output can be validated before it is
    // persisted or marked successful.
    const outputBuffer = await streamToValidatedBuffer(addAbortSignal(conversionSignal, outputStream), targetFmt, undefined, conversionSignal);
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
    const outputKey = storage.generateStorageKey(
      conversionJob.organizationId,
      conversionJob.userId,
      'outputs',
      outputExtension,
    );

    await storage.upload('outputs', outputKey, outputBuffer, mimeType, undefined, conversionSignal);
    await checkCancellation();
    if (conversionSignal.aborted) {
      await storage.delete('outputs', outputKey).catch(() => undefined);
      throw new Error('Conversion cancelled');
    }

    let outputFile;
    try {
      outputFile = await prisma.storedFile.create({
        data: {
          organizationId: conversionJob.organizationId,
          userId: conversionJob.userId,
          originalFilename: outputFilename,
          storageKey: outputKey,
          extension: outputExtension,
          mimeType,
          sizeBytes: outputBuffer.length,
          status: FileStatus.READY,
          expiresAt: new Date(
            Date.now() + Math.min(600, Math.max(60, Number(process.env.TEMP_FILE_MAX_TTL_SECONDS || 600))) * 1000,
          ),
        },
      });
    } catch (error) {
      await storage.delete('outputs', outputKey).catch(() => undefined);
      throw error;
    }

    await checkCancellation();
    if (conversionSignal.aborted) {
      await prisma.storedFile.delete({ where: { id: outputFile.id } }).catch(() => undefined);
      await storage.delete('outputs', outputKey).catch(() => undefined);
      throw new Error('Conversion cancelled');
    }

    const reservation = await prisma.quotaReservation.findFirst({
      where: { conversionJobId: jobId },
      select: { unitsReserved: true },
    });

    // 7. Update DB with completion, settle quota, and persist billable usage.
    await prisma.$transaction([
      prisma.conversionJob.update({
        where: { id: jobId },
        data: {
          status: JobStatus.COMPLETED,
          completedAt: new Date(),
          outputFileId: outputFile.id,
          progress: 100,
        },
      }),
      prisma.quotaReservation.updateMany({
        where: { conversionJobId: jobId, status: ReservationStatus.RESERVED },
        data: { status: ReservationStatus.SETTLED, settledAt: new Date() },
      }),
      prisma.conversionEvent.create({
        data: {
          conversionJobId: jobId,
          eventType: 'CONVERSION_COMPLETED',
          message: 'Conversion completed successfully and quota settled.',
        },
      }),
      prisma.usageRecord.upsert({
        where: { conversionJobId: jobId },
        update: {
          outputBytes: outputBuffer.length,
          processingMs: Date.now() - processingStartedAt,
          units: reservation?.unitsReserved || 1,
        },
        create: {
          organizationId: conversionJob.organizationId,
          userId: conversionJob.userId,
          conversionJobId: jobId,
          operation:
            options.pdfOperation ?? `${conversionJob.sourceFormat}.to.${conversionJob.targetFormat}`,
          inputBytes: conversionJob.sourceFile.sizeBytes,
          outputBytes: outputBuffer.length,
          processingMs: Date.now() - processingStartedAt,
          units: reservation?.unitsReserved || 1,
        },
      }),
    ]);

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
    if (retriable && job.attemptsMade + 1 < maxAttempts) {
      await prisma.$transaction([
        prisma.conversionJob.update({
          where: { id: jobId },
          data: { status: JobStatus.QUEUED, progress: 0 },
        }),
        prisma.conversionEvent.create({
          data: {
            conversionJobId: jobId,
            eventType: 'CONVERSION_RETRYING',
            message: safeErrorMessage(errorCode, error),
            metadataJson: { errorCode, attempt: job.attemptsMade + 1, maxAttempts },
          },
        }),
      ]);
      throw error;
    }

    await redis.del(secretKey).catch(() => undefined);
    await prisma.$transaction([
      prisma.conversionJob.update({
        where: { id: jobId },
        data: {
          status: JobStatus.FAILED,
          completedAt: new Date(),
          errorCode,
          errorMessage: failureMessage,
        },
      }),
      prisma.quotaReservation.updateMany({
        where: { conversionJobId: jobId, status: ReservationStatus.RESERVED },
        data: { status: ReservationStatus.RELEASED, settledAt: new Date() },
      }),
      prisma.conversionEvent.create({
        data: {
          conversionJobId: jobId,
          eventType: 'CONVERSION_FAILED',
          message: failureMessage,
          metadataJson: { errorCode },
        },
      }),
    ]);

    // Deterministic failures (unsupported input, invalid output, encrypted
    // files) cannot succeed on retry, so stop BullMQ from re-running them.
    throw retriable ? error : new UnrecoverableError(error?.message || String(error));
  } finally {
    clearInterval(cancellationInterval);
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

const workers = Object.values(QUEUE_NAMES).map((queueName) => {
  const worker = new Worker(queueName, processJob, { connection: redis });
  worker.on('failed', (job, err) => {
    logger.error({ queueName, jobId: job?.id, err }, 'Worker reported job failure');
  });
  return worker;
});


if (process.env.FEATURE_BLOG_STUDIO_SCRAPING === 'true') {
  const storefront = startStorefrontWorker(redis);
  storefront.on('error', (err) => logger.error({ err }, 'Storefront worker error'));
  workers.push(storefront);
}

const HEARTBEAT_KEY = `worker:heartbeat:${os.hostname()}:${process.pid}`;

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
  Object.entries(requiredEngineCommands).map(([name, spec]) => {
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
  await Promise.all(workers.map((w) => w.close()));
  await redis.del(HEARTBEAT_KEY).catch(() => undefined);
  await redis.quit().catch(() => undefined);
  await prisma.$disconnect();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
