import { MessageEvent } from '@nestjs/common';
import {
  EMPTY,
  Observable,
  merge,
  distinctUntilChanged,
  from,
  interval,
  map,
  startWith,
  switchMap,
  takeWhile,
} from 'rxjs';

const TERMINAL_STATUSES = new Set(['COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED']);

type JobStatusSnapshot = {
  status: string;
  progress: number | null;
  errorMessage: string | null;
  outputFileId: string | null;
};

/**
 * Emits a conversion job's status as SSE `progress` events whenever it
 * changes. Redis notifications prompt a database read, and polling covers
 * reconnects and missed notifications. A terminal state completes the stream.
 */
export function jobStatusStream<T extends JobStatusSnapshot>(
  loadStatus: () => Promise<T>,
  updates?: Observable<unknown>,
): Observable<MessageEvent> {
  return merge(interval(updates ? 5_000 : 1_000), updates ?? EMPTY).pipe(
    startWith(0),
    switchMap(() => from(loadStatus())),
    distinctUntilChanged(
      (previous, current) =>
        previous.status === current.status &&
        previous.progress === current.progress &&
        previous.errorMessage === current.errorMessage &&
        previous.outputFileId === current.outputFileId,
    ),
    takeWhile((job) => !TERMINAL_STATUSES.has(String(job.status)), true),
    map((job) => ({ type: 'progress', data: job }) as MessageEvent),
  );
}
