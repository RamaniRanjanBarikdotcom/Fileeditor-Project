import { spawn } from 'node:child_process';

interface ChildProcessOptions {
  timeout?: number;
  maxBuffer?: number;
  signal?: AbortSignal;
  input?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  windowsHide?: boolean;
  allowFailure?: boolean;
}

export function runChildProcess(command: string, args: string[], options: ChildProcessOptions = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(options.signal.reason);
      return;
    }
    const detached = process.platform !== 'win32';
    const child = spawn(command, args, {
      detached, env: options.env, cwd: options.cwd, windowsHide: options.windowsHide,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const maxBuffer = options.maxBuffer ?? 10 * 1024 * 1024;
    let bytes = 0;
    let failure: Error | undefined;
    const stop = (error: Error) => {
      if (failure) return;
      failure = error;
      if (detached && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      } else {
        child.kill('SIGKILL');
      }
    };
    const onAbort = () => {
      stop(options.signal?.reason instanceof Error ? options.signal.reason : new Error('Conversion cancelled.'));
    };
    const timer = setTimeout(() => stop(new Error(`${command} timed out.`)), options.timeout ?? 60_000);
    timer.unref();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const capture = (chunks: Buffer[]) => (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBuffer) {
        stop(new Error(`${command} exceeded its diagnostic output limit.`));
        return;
      }
      chunks.push(chunk);
    };
    child.stdout.on('data', capture(stdout));
    child.stderr.on('data', capture(stderr));
    child.stdin.on('error', (error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EPIPE') stop(error);
    });
    child.once('error', (error) => {
      failure ??= (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? Object.assign(new Error(`Required engine not found: ${command}`), { code: 'ENOENT' })
        : error;
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (failure) {
        reject(failure);
        return;
      }
      const result = {
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      };
      if (code !== 0 && !options.allowFailure) {
        reject(Object.assign(new Error(`${command} exited with code ${code}.`), result));
        return;
      }
      resolve(result);
    });
    child.stdin.end(options.input);
  });
}

export function conversionTimeoutMs(env: NodeJS.ProcessEnv, sourceFormat?: string): number {
  const configured = Number(sourceFormat === 'url'
    ? env.URL_CONVERSION_TIMEOUT_MS ?? env.CONVERSION_TIMEOUT_MS
    : env.CONVERSION_TIMEOUT_MS);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 240_000;
}
