'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { differenceInMinutes, format as formatDate, isToday } from 'date-fns';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Globe,
  History,
  Loader2,
  RefreshCw,
  ScanText,
  ShieldCheck,
  UploadCloud,
  Wrench,
  X,
} from 'lucide-react';
import { fetchWithAuth } from '../../lib/api';
import { ConversionQualityWarning } from '../../components/ConversionQualityWarning';
import { followJobEvents, JobEventsError, JobStatusEvent } from '../../lib/job-events';
import {
  ACCEPTED_FILE_EXTENSIONS,
  ACCEPTED_FILE_SUMMARY,
  ConversionQuality,
  FORMAT_LABELS,
  QUALITY_LABELS,
  SourceFormat,
  TargetFormat,
  conversionsFor,
  detectSourceFormat,
  formatBytes,
  parseWebUrl,
} from '../../lib/workspace-conversions';
import {
  Badge,
  JobStatusBadge,
  PageHeader,
  Panel,
  buttonGhost,
  buttonPrimary,
  buttonSecondary,
  focusRingClass,
} from '../../components/workspace/WorkspaceUI';

// ─── Persistence of an in-flight job across reloads ─────────────────────────

const STORED_JOB_ID = 'active_job_workspace';
const STORED_JOB_TIME = 'active_job_time_workspace';
const STORED_JOB_META = 'active_job_meta_workspace';
const JOB_DEADLINE_MS = 240_000;

interface JobMeta {
  sourceName: string;
  source: SourceFormat;
  target: TargetFormat;
}

interface RunningJob extends JobMeta {
  id: string | null;
  startedAt: number;
  stage: 'upload' | 'queue' | 'convert';
  progress: number;
}

interface FinishedJob extends JobMeta {
  id: string;
  outputName: string | null;
  downloadUrl: string;
  qualityLevel?: JobStatusEvent['qualityLevel'];
}

interface RecentJob {
  id: string;
  filename: string;
  sourceFormat: string;
  targetFormat: string;
  status: string;
  createdAt: string;
}

const RUNNING_STATUSES = new Set(['PROCESSING', 'OUTPUT_VALIDATION']);

// ─── Visual language for formats ────────────────────────────────────────────

const FORMAT_TONES: Record<string, string> = {
  pdf: 'bg-red-50 text-red-600 ring-red-600/10 dark:bg-red-500/10 dark:text-red-400',
  docx: 'bg-blue-50 text-blue-600 ring-blue-600/10 dark:bg-blue-500/10 dark:text-blue-400',
  xlsx: 'bg-emerald-50 text-emerald-600 ring-emerald-600/10 dark:bg-emerald-500/10 dark:text-emerald-400',
  csv: 'bg-emerald-50 text-emerald-600 ring-emerald-600/10 dark:bg-emerald-500/10 dark:text-emerald-400',
  pptx: 'bg-orange-50 text-orange-600 ring-orange-600/10 dark:bg-orange-500/10 dark:text-orange-400',
  json: 'bg-amber-50 text-amber-700 ring-amber-600/10 dark:bg-amber-500/10 dark:text-amber-400',
  html: 'bg-amber-50 text-amber-700 ring-amber-600/10 dark:bg-amber-500/10 dark:text-amber-400',
  markdown: 'bg-teal-50 text-teal-600 ring-teal-600/10 dark:bg-teal-500/10 dark:text-teal-400',
  txt: 'bg-slate-100 text-slate-600 ring-slate-600/10 dark:bg-slate-800 dark:text-slate-300',
  png: 'bg-sky-50 text-sky-600 ring-sky-600/10 dark:bg-sky-500/10 dark:text-sky-400',
  jpg: 'bg-sky-50 text-sky-600 ring-sky-600/10 dark:bg-sky-500/10 dark:text-sky-400',
  zip: 'bg-sky-50 text-sky-600 ring-sky-600/10 dark:bg-sky-500/10 dark:text-sky-400',
  url: 'bg-indigo-50 text-indigo-600 ring-indigo-600/10 dark:bg-indigo-500/10 dark:text-indigo-300',
};

const QUALITY_TONES: Record<ConversionQuality, 'success' | 'progress' | 'neutral'> = {
  A: 'success',
  B: 'progress',
  C: 'neutral',
};

function formatName(format: string): string {
  return FORMAT_LABELS[format as SourceFormat]?.name ?? format.toUpperCase();
}

function FormatTile({ format, size = 'md' }: { format: string; size?: 'sm' | 'md' | 'lg' }) {
  const label = format === 'url' ? 'URL' : format === 'markdown' ? 'MD' : format.slice(0, 4).toUpperCase();
  const dimensions =
    size === 'lg' ? 'h-12 w-12 text-xs' : size === 'sm' ? 'h-8 w-8 text-[9px]' : 'h-10 w-10 text-[10px]';
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-xl font-bold tracking-wide ring-1 ring-inset ${dimensions} ${FORMAT_TONES[format] ?? FORMAT_TONES.txt}`}
    >
      {format === 'url' ? <Globe className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5'} /> : label}
    </span>
  );
}

function StepLabel({ number, title, hint }: { number: number; title: string; hint?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-2.5">
      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white dark:bg-white dark:text-slate-900">
        {number}
      </span>
      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>
      {hint && <span className="text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </div>
  );
}

/** Compact relative time for narrow lists: "just now", "12 min ago", "3:41 PM", "Dec 4". */
function formatWhen(value: string): string {
  const date = new Date(value);
  const minutes = differenceInMinutes(new Date(), date);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return isToday(date) ? formatDate(date, 'p') : formatDate(date, 'MMM d');
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function readJson(response: Response): Promise<any> {
  return response.json().catch(() => null);
}

// ─── Page ───────────────────────────────────────────────────────────────────

export default function WorkspaceConverterPage() {
  const [mode, setMode] = useState<'file' | 'url'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [urlText, setUrlText] = useState('');
  const [urlTouched, setUrlTouched] = useState(false);
  const [target, setTarget] = useState<TargetFormat | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<RunningJob | null>(null);
  const [finished, setFinished] = useState<FinishedJob | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [recent, setRecent] = useState<RecentJob[] | null>(null);
  const [recentError, setRecentError] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const urlInputId = useId();
  const urlErrorId = useId();

  const fileSource = file ? detectSourceFormat(file.name) : null;
  const parsedUrl = parseWebUrl(urlText);
  const source: SourceFormat | null = mode === 'url' ? (parsedUrl ? 'url' : null) : fileSource;
  const options = useMemo(() => conversionsFor(mode === 'url' ? 'url' : fileSource), [mode, fileSource]);
  const selectedTarget = options.find((option) => option.target === target)?.target ?? options[0]?.target ?? null;
  const unsupportedFile = mode === 'file' && file !== null && fileSource === null;
  const showUrlError = mode === 'url' && urlTouched && urlText.trim() !== '' && !parsedUrl;
  // An address that is typed but invalid still enables Convert, which then explains the problem.
  const canConvert = !running && Boolean(selectedTarget) && (mode === 'url' ? urlText.trim() !== '' : Boolean(source));

  // ─── Recent conversions ───────────────────────────────────────────────────

  const loadRecent = useCallback(async () => {
    try {
      const response = await fetchWithAuth('/api/v1/conversions?pageSize=5');
      const data = await readJson(response);
      if (!response.ok || !data?.success) throw new Error();
      setRecent(data.items ?? []);
      setRecentError(false);
    } catch {
      setRecentError(true);
      setRecent((current) => current ?? []);
    }
  }, []);

  useEffect(() => {
    // Loading external data after mount is intended here.
    // oxlint-disable-next-line react/set-state-in-effect
    void loadRecent();
  }, [loadRecent]);

  // ─── Job tracking ─────────────────────────────────────────────────────────

  const clearStoredJob = useCallback(() => {
    localStorage.removeItem(STORED_JOB_ID);
    localStorage.removeItem(STORED_JOB_TIME);
    localStorage.removeItem(STORED_JOB_META);
  }, []);

  const followJob = useCallback(
    (id: string, startedAt: number, meta: JobMeta) => {
      streamAbortRef.current?.abort();
      const controller = new AbortController();
      streamAbortRef.current = controller;

      const fail = (message: string) => {
        clearStoredJob();
        setRunning(null);
        setError(message);
        void loadRecent();
      };

      const deadline = window.setTimeout(
        () => {
          controller.abort();
          fail('This conversion took longer than 4 minutes and was stopped. Try again, or use a smaller file.');
        },
        Math.max(1_000, JOB_DEADLINE_MS - (Date.now() - startedAt)),
      );

      const finish = async (job: JobStatusEvent) => {
        if (job.status !== 'COMPLETED') {
          fail(
            job.status === 'CANCELLED'
              ? 'The conversion was cancelled.'
              : job.errorMessage || 'The conversion failed. Try another output format or a different file.',
          );
          return;
        }
        const response = await fetchWithAuth(`/api/v1/conversions/${id}/download-url`, { method: 'POST' });
        const data = await readJson(response);
        if (!data?.success || !data.data?.url) {
          fail('The file was converted, but the download link could not be created. Open History to try again.');
          return;
        }
        clearStoredJob();
        setRunning(null);
        setFinished({
          ...meta,
          id,
          outputName: job.outputFilename ?? null,
          downloadUrl: data.data.url,
          qualityLevel: job.qualityLevel,
        });
        void loadRecent();
      };

      void followJobEvents(`/api/v1/conversions/${id}/events`, {
        signal: controller.signal,
        onStatus: (job) =>
          setRunning((current) =>
            current && current.id === id
              ? {
                  ...current,
                  stage: RUNNING_STATUSES.has(job.status) ? 'convert' : 'queue',
                  progress: Math.max(current.progress, Math.min(99, job.progress ?? 0)),
                }
              : current,
          ),
      })
        .then(finish)
        .catch((streamError) => {
          // Aborts come from cancel, unmount or the deadline, which own the UI state.
          if (controller.signal.aborted) return;
          fail(
            streamError instanceof JobEventsError
              ? streamError.message
              : 'We lost track of this conversion. Check History in a moment.',
          );
        })
        .finally(() => window.clearTimeout(deadline));
    },
    [clearStoredJob, loadRecent],
  );

  // Resume a job that was running when the page was reloaded or left.
  useEffect(() => {
    const id = localStorage.getItem(STORED_JOB_ID);
    const startedAt = Number(localStorage.getItem(STORED_JOB_TIME));
    if (id && startedAt) {
      let meta: JobMeta = { sourceName: 'Your file', source: 'pdf', target: 'pdf' };
      try {
        meta = { ...meta, ...JSON.parse(localStorage.getItem(STORED_JOB_META) || '{}') };
      } catch {
        // Older entries have no metadata; the generic label is enough.
      }
      // Restoring a localStorage-backed job is intentionally performed after hydration.
      // oxlint-disable-next-line react/set-state-in-effect
      setRunning({ ...meta, id, startedAt, stage: 'queue', progress: 0 });
      followJob(id, startedAt, meta);
    }
    return () => {
      streamAbortRef.current?.abort();
      uploadAbortRef.current?.abort();
    };
  }, [followJob]);

  // Elapsed-time clock while a job runs.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (finished) resultHeadingRef.current?.focus();
  }, [finished]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  const chooseFile = (next: File | undefined | null) => {
    if (!next) return;
    setFile(next);
    setTarget(null);
    setError(null);
  };

  const switchMode = (next: 'file' | 'url') => {
    if (next === mode) return;
    setMode(next);
    setTarget(null);
    setError(null);
  };

  const startConversion = async () => {
    if (mode === 'url' && !parsedUrl) {
      setUrlTouched(true);
      urlInputRef.current?.focus();
      return;
    }
    if (!source || !selectedTarget || running) return;
    const meta: JobMeta = {
      sourceName: mode === 'url' ? new URL(parsedUrl!).hostname : file!.name,
      source,
      target: selectedTarget,
    };
    const startedAt = Date.now();
    setError(null);
    setFinished(null);
    setNow(startedAt);
    setRunning({ ...meta, id: null, startedAt, stage: 'upload', progress: 0 });

    const uploadController = new AbortController();
    uploadAbortRef.current = uploadController;

    try {
      const formData = new FormData();
      if (mode === 'url') {
        formData.append('file', new Blob([parsedUrl!], { type: 'text/uri-list' }), 'webpage.url');
      } else {
        formData.append('file', file!);
      }
      const uploadRes = await fetchWithAuth('/api/v1/files/upload', {
        method: 'POST',
        body: formData,
        signal: uploadController.signal,
      });
      const upload = await readJson(uploadRes);
      if (!upload?.success) {
        throw new Error(upload?.error?.message || (mode === 'url' ? 'That web address could not be used.' : 'The file could not be uploaded.'));
      }

      const conversionRes = await fetchWithAuth('/api/v1/conversions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceFileId: upload.data.id, targetFormat: selectedTarget }),
        signal: uploadController.signal,
      });
      const conversion = await readJson(conversionRes);
      if (!conversion?.success) {
        throw new Error(conversion?.error?.message || 'The conversion could not be started.');
      }

      const id: string = conversion.data.id;
      localStorage.setItem(STORED_JOB_ID, id);
      localStorage.setItem(STORED_JOB_TIME, String(startedAt));
      localStorage.setItem(STORED_JOB_META, JSON.stringify(meta));
      setRunning((current) => (current ? { ...current, id, stage: 'queue' } : current));
      followJob(id, startedAt, meta);
      void loadRecent();
    } catch (startError) {
      if (uploadController.signal.aborted) return;
      setRunning(null);
      setError(startError instanceof Error ? startError.message : 'The conversion could not be started.');
    } finally {
      if (uploadAbortRef.current === uploadController) uploadAbortRef.current = null;
    }
  };

  const cancelConversion = async () => {
    const id = running?.id;
    uploadAbortRef.current?.abort();
    streamAbortRef.current?.abort();
    clearStoredJob();
    setRunning(null);
    if (id) {
      try {
        await fetchWithAuth(`/api/v1/conversions/${id}/cancel`, { method: 'POST' });
      } catch {
        // The server may already be unreachable; the local job is cleared either way.
      }
      void loadRecent();
    }
  };

  /** Back to the form with the same source, to pick another output. */
  const convertAgain = () => {
    setFinished(null);
    setTarget(null);
  };

  const startOver = () => {
    setFinished(null);
    setFile(null);
    setUrlText('');
    setUrlTouched(false);
    setTarget(null);
    setError(null);
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Converter"
        title="Convert a file or web page"
        description="Upload a document or paste a link, choose what you need, and download the result. Files and results are deleted automatically after 10 minutes."
        actions={
          <>
            <Link href="/app/tools" className={buttonSecondary}>
              <Wrench className="h-4 w-4" aria-hidden="true" />
              All tools
            </Link>
            <Link href="/app/history" className={buttonSecondary}>
              <History className="h-4 w-4" aria-hidden="true" />
              History
            </Link>
          </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {running ? (
            <ProgressCard job={running} now={now} onCancel={cancelConversion} />
          ) : finished ? (
            <ResultCard
              job={finished}
              headingRef={resultHeadingRef}
              onConvertAgain={convertAgain}
              onStartOver={startOver}
            />
          ) : (
            <Panel bodyClassName="divide-y divide-slate-100 dark:divide-slate-800">
              {/* Step 1: source */}
              <div className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <StepLabel number={1} title="Choose what to convert" />
                  <div
                    role="radiogroup"
                    aria-label="Source type"
                    className="mb-3 inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
                  >
                    {(
                      [
                        ['file', 'File', UploadCloud],
                        ['url', 'Web page', Globe],
                      ] as const
                    ).map(([value, label, Icon]) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={mode === value}
                        onClick={() => switchMode(value)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${focusRingClass} ${
                          mode === value
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-white'
                            : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {mode === 'file' ? (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={ACCEPTED_FILE_EXTENSIONS}
                      className="sr-only"
                      tabIndex={-1}
                      onChange={(event) => {
                        chooseFile(event.target.files?.[0]);
                        event.target.value = '';
                      }}
                    />
                    {file ? (
                      <div
                        className={`flex items-center gap-3 rounded-xl border p-3 sm:p-4 ${
                          unsupportedFile
                            ? 'border-red-200 bg-red-50/60 dark:border-red-500/30 dark:bg-red-500/5'
                            : 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40'
                        }`}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                          event.preventDefault();
                          chooseFile(event.dataTransfer.files?.[0]);
                        }}
                      >
                        <FormatTile format={fileSource ?? file.name.split('.').pop() ?? '?'} size="lg" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-white" title={file.name}>
                            {file.name}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {formatBytes(file.size)}
                            {fileSource && ` · ${formatName(fileSource)}`}
                          </p>
                        </div>
                        <button type="button" onClick={() => fileInputRef.current?.click()} className={buttonGhost}>
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFile(null);
                            setError(null);
                          }}
                          className={`${buttonGhost} px-2`}
                          aria-label={`Remove ${file.name}`}
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        onDragEnter={(event) => {
                          event.preventDefault();
                          setDragging(true);
                        }}
                        onDragOver={(event) => event.preventDefault()}
                        onDragLeave={(event) => {
                          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          setDragging(false);
                          chooseFile(event.dataTransfer.files?.[0]);
                        }}
                        className={`group flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors sm:py-12 ${focusRingClass} ${
                          dragging
                            ? 'border-indigo-500 bg-indigo-50 dark:border-indigo-400 dark:bg-indigo-500/10'
                            : 'border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/40 dark:border-slate-700 dark:bg-slate-800/30 dark:hover:border-indigo-500/60 dark:hover:bg-indigo-500/5'
                        }`}
                      >
                        <span
                          className={`mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-sm ring-1 ring-slate-200 transition-transform group-hover:-translate-y-0.5 dark:bg-slate-900 dark:text-indigo-400 dark:ring-slate-700 ${
                            dragging ? '-translate-y-0.5' : ''
                          }`}
                        >
                          <UploadCloud className="h-6 w-6" aria-hidden="true" />
                        </span>
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {dragging ? 'Drop to add your file' : (
                            <>
                              Drag a file here or <span className="text-indigo-600 dark:text-indigo-400">browse</span>
                            </>
                          )}
                        </span>
                        <span className="mt-1.5 max-w-md text-xs leading-5 text-slate-500 dark:text-slate-400">
                          {ACCEPTED_FILE_SUMMARY}
                        </span>
                      </button>
                    )}
                    {unsupportedFile && (
                      <p className="mt-2 flex items-start gap-1.5 text-sm text-red-600 dark:text-red-400" role="alert">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        This file type can&apos;t be converted here. Choose one of: {ACCEPTED_FILE_SUMMARY}.
                      </p>
                    )}
                  </>
                ) : (
                  <div>
                    <label htmlFor={urlInputId} className="sr-only">
                      Web page address
                    </label>
                    <div className="relative">
                      <Globe
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        ref={urlInputRef}
                        id={urlInputId}
                        type="url"
                        inputMode="url"
                        autoComplete="url"
                        spellCheck={false}
                        value={urlText}
                        onChange={(event) => {
                          setUrlText(event.target.value);
                          setError(null);
                        }}
                        onBlur={() => setUrlTouched(true)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            setUrlTouched(true);
                            void startConversion();
                          }
                        }}
                        placeholder="https://example.com/article"
                        aria-invalid={showUrlError}
                        aria-describedby={urlErrorId}
                        className={`h-12 w-full rounded-xl border bg-white pl-10 pr-4 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:ring-4 dark:bg-slate-950 dark:text-white ${
                          showUrlError
                            ? 'border-red-300 focus:border-red-400 focus:ring-red-500/10 dark:border-red-500/50'
                            : 'border-slate-200 focus:border-indigo-400 focus:ring-indigo-500/10 dark:border-slate-700'
                        }`}
                      />
                    </div>
                    <p
                      id={urlErrorId}
                      className={`mt-2 text-xs ${showUrlError ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}
                    >
                      {showUrlError
                        ? 'Enter a full web address, such as https://example.com/page.'
                        : 'Public pages only. The page is opened in an isolated browser, exactly as a visitor would see it.'}
                    </p>
                  </div>
                )}
              </div>

              {/* Step 2: output */}
              <div className="p-5 sm:p-6">
                <StepLabel
                  number={2}
                  title="Choose the output"
                  hint={source ? `${options.length} option${options.length === 1 ? '' : 's'} for ${formatName(source)}` : undefined}
                />
                {options.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    {mode === 'url'
                      ? 'Enter a web address to see the formats you can save it as.'
                      : 'Add a file to see the formats it can be converted to.'}
                  </p>
                ) : (
                  <div role="radiogroup" aria-label="Output format" className="grid gap-3 sm:grid-cols-2">
                    {options.map((option) => {
                      const selected = option.target === selectedTarget;
                      const label = FORMAT_LABELS[option.target];
                      return (
                        <button
                          key={option.target}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => setTarget(option.target)}
                          className={`relative flex items-start gap-3 rounded-xl border p-4 text-left transition ${focusRingClass} ${
                            selected
                              ? 'border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-500 dark:border-indigo-400 dark:bg-indigo-500/10 dark:ring-indigo-400'
                              : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:border-slate-600 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <FormatTile format={option.target} />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white">{label.name}</span>
                              <span className="text-xs text-slate-400">{label.ext}</span>
                              <Badge tone={QUALITY_TONES[option.quality]}>{QUALITY_LABELS[option.quality]}</Badge>
                            </span>
                            <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">
                              {option.note}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                              selected
                                ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-400 dark:bg-indigo-400 dark:text-slate-900'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {selected && <Check className="h-3 w-3" strokeWidth={3} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 3: convert */}
              <div className="space-y-4 rounded-b-2xl bg-slate-50/70 p-5 sm:p-6 dark:bg-slate-900/60">
                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-semibold">The conversion didn&apos;t finish</p>
                      <p className="mt-0.5 break-words text-red-700 dark:text-red-300/90">{error}</p>
                    </div>
                  </div>
                )}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="min-w-0 text-sm text-slate-600 dark:text-slate-400">
                    {mode === 'url' && urlText.trim() && !parsedUrl ? (
                      'Check the web address, then convert.'
                    ) : source && selectedTarget ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-slate-900 dark:text-white">
                          {mode === 'url' ? new URL(parsedUrl!).hostname : file?.name}
                        </span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                        <span className="shrink-0 font-medium text-slate-900 dark:text-white">
                          {FORMAT_LABELS[selectedTarget].name}
                        </span>
                      </span>
                    ) : (
                      'Complete steps 1 and 2 to convert.'
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => void startConversion()}
                    disabled={!canConvert}
                    className={`${buttonPrimary} w-full sm:w-auto sm:min-w-40`}
                  >
                    {error ? <RefreshCw className="h-4 w-4" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                    {error ? 'Try again' : 'Convert'}
                  </button>
                </div>
              </div>
            </Panel>
          )}
        </div>

        <aside className="space-y-6">
          <RecentPanel items={recent} failed={recentError} onRetry={() => void loadRecent()} />
          <Panel title="Good to know" bodyClassName="p-5">
            <ul className="space-y-4 text-sm">
              {(
                [
                  {
                    Icon: ShieldCheck,
                    title: 'Private by default',
                    body: 'Uploads are scanned for malware and deleted, with the results, after 10 minutes.',
                  },
                  {
                    Icon: ScanText,
                    title: 'Scanned PDFs work',
                    body: 'Pages without selectable text are read with OCR when converting to Word or text.',
                  },
                  {
                    Icon: FileText,
                    title: 'Need to merge or compress?',
                    body: (
                      <>
                        Merge, split, compress and 40+ other PDF tools are in{' '}
                        <Link href="/app/tools" className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
                          All tools
                        </Link>
                        .
                      </>
                    ),
                  },
                ] as const
              ).map(({ Icon, title, body }) => (
                <li key={title} className="flex gap-3">
                  <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block font-semibold text-slate-900 dark:text-white">{title}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-500 dark:text-slate-400">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

// ─── Progress ───────────────────────────────────────────────────────────────

const STAGES = [
  { key: 'upload', label: 'Upload' },
  { key: 'queue', label: 'In queue' },
  { key: 'convert', label: 'Converting' },
  { key: 'ready', label: 'Ready' },
] as const;

function ProgressCard({ job, now, onCancel }: { job: RunningJob; now: number; onCancel: () => void }) {
  const stageIndex = STAGES.findIndex((stage) => stage.key === job.stage);
  const statusText =
    job.stage === 'upload'
      ? 'Uploading and checking your file…'
      : job.stage === 'queue'
        ? 'Waiting for a free converter…'
        : 'Converting…';
  const percent = job.stage === 'convert' ? Math.max(5, job.progress) : null;

  return (
    <Panel bodyClassName="p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <FormatTile format={job.source} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-slate-900 dark:text-white" title={job.sourceName}>
            {job.sourceName}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
            {formatName(job.source)}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            {formatName(job.target)}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {formatElapsed(now - job.startedAt)}
        </span>
      </div>

      <ol className="mt-8 grid grid-cols-4 gap-2" aria-label="Conversion progress">
        {STAGES.map((stage, index) => {
          const done = index < stageIndex;
          const current = index === stageIndex;
          return (
            <li key={stage.key} className="min-w-0" aria-current={current ? 'step' : undefined}>
              <div
                className={`h-1.5 overflow-hidden rounded-full ${
                  done ? 'bg-indigo-600 dark:bg-indigo-400' : 'bg-slate-200 dark:bg-slate-800'
                }`}
              >
                {current && (
                  <div
                    className={`h-full rounded-full bg-indigo-600 dark:bg-indigo-400 ${percent === null ? 'w-1/3 animate-pulse' : 'transition-[width] duration-500'}`}
                    style={percent === null ? undefined : { width: `${percent}%` }}
                  />
                )}
              </div>
              <p
                className={`mt-2 truncate text-xs font-medium ${
                  current
                    ? 'text-indigo-700 dark:text-indigo-300'
                    : done
                      ? 'text-slate-700 dark:text-slate-300'
                      : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {done && <Check className="mr-1 inline h-3 w-3" aria-hidden="true" />}
                {stage.label}
              </p>
            </li>
          );
        })}
      </ol>

      <div className="mt-8 flex flex-col gap-4 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <p className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300" role="status" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          {statusText}
          {percent !== null && <span className="tabular-nums text-slate-400">{percent}%</span>}
        </p>
        <button type="button" onClick={onCancel} className={buttonSecondary}>
          <X className="h-4 w-4" aria-hidden="true" />
          Cancel
        </button>
      </div>
      <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
        You can leave this page. The conversion keeps running and picks up here when you come back.
      </p>
    </Panel>
  );
}

// ─── Result ─────────────────────────────────────────────────────────────────

function ResultCard({
  job,
  headingRef,
  onConvertAgain,
  onStartOver,
}: {
  job: FinishedJob;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onConvertAgain: () => void;
  onStartOver: () => void;
}) {
  const fallbackName = `${job.sourceName.replace(/\.[^.]+$/, '')}${FORMAT_LABELS[job.target].ext}`;
  return (
    <Panel bodyClassName="p-6 sm:p-8">
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/50 dark:bg-emerald-500/10 dark:text-emerald-400 dark:ring-emerald-500/5">
          <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
        </span>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="mt-5 text-xl font-bold tracking-tight text-slate-900 outline-none dark:text-white"
        >
          Your file is ready
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Converted from {formatName(job.source)} to {formatName(job.target)}.
        </p>
      </div>

      <ConversionQualityWarning qualityLevel={job.qualityLevel} />

      <div className="mx-auto mt-6 flex max-w-lg items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4 dark:border-slate-700 dark:bg-slate-800/40">
        <FormatTile format={job.target} />
        <p className="min-w-0 flex-1 truncate text-left text-sm font-semibold text-slate-900 dark:text-white" title={job.outputName ?? fallbackName}>
          {job.outputName ?? fallbackName}
        </p>
        <a href={job.downloadUrl} download className={`${buttonPrimary} h-10 px-4`}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </a>
      </div>
      <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
        The download is available for 10 minutes, then the file is deleted.
      </p>

      <div className="mt-8 flex flex-col justify-center gap-2 border-t border-slate-100 pt-6 sm:flex-row dark:border-slate-800">
        <button type="button" onClick={onConvertAgain} className={buttonSecondary}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Same {job.source === 'url' ? 'page' : 'file'}, another format
        </button>
        <button type="button" onClick={onStartOver} className={buttonSecondary}>
          <UploadCloud className="h-4 w-4" aria-hidden="true" />
          Convert something new
        </button>
      </div>
    </Panel>
  );
}

// ─── Recent conversions ─────────────────────────────────────────────────────

function RecentPanel({
  items,
  failed,
  onRetry,
}: {
  items: RecentJob[] | null;
  failed: boolean;
  onRetry: () => void;
}) {
  return (
    <Panel
      title="Recent conversions"
      action={
        <Link href="/app/history" className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
          View all
        </Link>
      }
      bodyClassName="p-2"
    >
      {items === null ? (
        <ul className="space-y-1" aria-busy="true" aria-label="Loading recent conversions">
          {[0, 1, 2].map((key) => (
            <li key={key} className="flex items-center gap-3 p-3">
              <span className="h-8 w-8 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
              <span className="flex-1 space-y-2">
                <span className="block h-3 w-3/4 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
                <span className="block h-2.5 w-1/2 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
              </span>
            </li>
          ))}
        </ul>
      ) : failed && items.length === 0 ? (
        <div className="px-3 py-6 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">Recent conversions couldn&apos;t be loaded.</p>
          <button type="button" onClick={onRetry} className={`${buttonGhost} mt-2`}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
          Your conversions will appear here.
        </p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 rounded-xl p-3">
              <FormatTile format={item.sourceFormat} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-900 dark:text-white" title={item.filename}>
                  {item.sourceFormat === 'url' ? 'Web page' : item.filename}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  to {formatName(item.targetFormat)} · {formatWhen(item.createdAt)}
                </p>
              </div>
              <JobStatusBadge status={item.status} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
