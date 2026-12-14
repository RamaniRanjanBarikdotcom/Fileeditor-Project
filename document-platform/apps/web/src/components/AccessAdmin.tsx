'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchApi } from '../lib/api';

export function useAccessResource<T>(endpoint: string | null, scope?: string | null) {
  const [state, setState] = useState<{ endpoint: string; scope?: string | null; data?: T; error?: string; fetchedAt: number }>();
  const revision = useRef(0);
  const reload = useCallback(async () => {
    if (!endpoint) return;
    const current = ++revision.current;
    const result = await fetchApi<T>(endpoint);
    if (current === revision.current) setState({ endpoint, scope, data: result.data, error: result.error?.message, fetchedAt: Date.now() });
  }, [endpoint, scope]);
  useEffect(() => {
    void reload();
    return () => { revision.current += 1; };
  }, [reload]);
  const matched = state?.endpoint === endpoint && state?.scope === scope ? state : undefined;
  return { data: matched?.data, error: matched?.error, fetchedAt: matched?.fetchedAt, loading: !!endpoint && !matched, reload };
}

export function AdminHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">{title}</h1>
      {children}
    </header>
  );
}

export function AdminPanel({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-5 min-w-0 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
      {title && <h2 className="mb-3 text-base font-semibold text-slate-950 dark:text-white">{title}</h2>}
      {children}
    </section>
  );
}

export function AdminMessage({ error, loading, success }: { error?: string; loading?: boolean; success?: string }) {
  if (error) return <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>;
  if (loading || success) return <p role="status" className="mb-3 text-sm text-slate-600 dark:text-slate-300">{success || 'Loading…'}</p>;
  return null;
}

export function AdminTable({ label, columns, children }: { label: string; columns: string[]; children: ReactNode }) {
  return (
    <div tabIndex={0} role="region" aria-label={label} className="max-w-full overflow-x-auto rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-500">
      <table className="w-full min-w-max border-collapse text-left text-sm [&_td]:px-3 [&_td]:py-2.5">
        <thead className="border-b border-slate-200 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
          <tr>{columns.map((column) => <th key={column} scope="col" className="px-3 py-2">{column}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-200 text-slate-800 dark:divide-slate-800 dark:text-slate-200">{children}</tbody>
      </table>
    </div>
  );
}

export function AdminDialog({ title, open, onClose, children }: {
  title: string; open: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = dialog.current;
    if (!current) return;
    if (open && !current.open) current.showModal();
    if (!open && current.open) current.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-label={title} onClose={onClose}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-slate-200 bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/60 dark:border-slate-700 dark:bg-slate-900 dark:text-white">
      <h2 className="mb-4 text-lg font-bold">{title}</h2>
      {children}
    </dialog>
  );
}
