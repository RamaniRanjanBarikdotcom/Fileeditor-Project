'use client';

import { useState, type FormEvent } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, useAccessResource } from '../../../components/AccessAdmin';
import { fetchApi } from '../../../lib/api';
import { useAccess, useCan } from '../../../lib/access';

type Note = { id: string; title: string; body: string; createdByUserId: string; createdAt: string; updatedAt: string };

/** Team Notes: the internal proof app for docs/ADDING_AN_APP.md (ACC-802). */
export default function TeamNotesPage() {
  const { access } = useAccess();
  const canRead = useCan('notes.notes.read');
  const canManage = useCan('notes.notes.manage');
  const canDelete = useCan('notes.notes.delete');
  const notes = useAccessResource<Note[]>(canRead ? '/notes' : null, access?.tenant?.id);
  const [draft, setDraft] = useState({ title: '', body: '' });
  const [editing, setEditing] = useState<{ id: string; title: string; body: string } | null>(null);
  const [status, setStatus] = useState<{ error?: string; success?: string }>({});
  const [busy, setBusy] = useState(false);

  async function run(request: () => ReturnType<typeof fetchApi>, success: string) {
    setBusy(true);
    const result = await request();
    setBusy(false);
    if (!result.success) {
      setStatus({ error: result.error?.message ?? 'The note could not be saved.' });
      return false;
    }
    setStatus({ success });
    await notes.reload();
    return true;
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    const saved = await run(() => fetchApi('/notes', { method: 'POST', body: JSON.stringify(draft) }), 'Note added.');
    if (saved) setDraft({ title: '', body: '' });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const { id, title, body } = editing;
    const saved = await run(
      () => fetchApi(`/notes/${id}`, { method: 'PATCH', body: JSON.stringify({ title, body }) }), 'Note updated.');
    if (saved) setEditing(null);
  }

  async function remove(note: Note) {
    if (!window.confirm(`Delete “${note.title}”? This cannot be undone.`)) return;
    await run(() => fetchApi(`/notes/${note.id}`, { method: 'DELETE' }), 'Note deleted.');
  }

  if (!canRead) {
    return (
      <div className="mx-auto max-w-4xl">
        <AdminHeading title="Team Notes" />
        <AdminMessage error="You need permission to view workspace notes." />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <AdminHeading title="Team Notes" />
      <AdminMessage error={status.error ?? notes.error} success={status.success} loading={notes.loading} />
      {canManage && (
        <AdminPanel title="New note">
          <form onSubmit={create} className="grid gap-3">
            <label className="grid gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">Title
              <input className="input" required maxLength={160} value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">Note
              <textarea className="input min-h-24" maxLength={20000} value={draft.body}
                onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
            </label>
            <div><button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Add note</button></div>
          </form>
        </AdminPanel>
      )}
      {notes.data && !notes.data.length && <AdminPanel><p className="text-sm text-slate-600 dark:text-slate-300">No notes yet.</p></AdminPanel>}
      {notes.data?.map((note) => (
        <AdminPanel key={note.id}>
          {editing?.id === note.id ? (
            <form onSubmit={save} className="grid gap-3">
              <label className="grid gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">Title
                <input className="input" required maxLength={160} value={editing.title}
                  onChange={(event) => setEditing({ ...editing, title: event.target.value })} />
              </label>
              <label className="grid gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">Note
                <textarea className="input min-h-24" maxLength={20000} value={editing.body}
                  onChange={(event) => setEditing({ ...editing, body: event.target.value })} />
              </label>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Save</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          ) : (
            <article>
              <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-950 dark:text-white">{note.title}</h2>
                <div className="flex gap-2">
                  {canManage && <button type="button" className="btn btn-ghost btn-sm"
                    onClick={() => setEditing({ id: note.id, title: note.title, body: note.body })}>Edit</button>}
                  {canDelete && <button type="button" className="btn btn-ghost btn-sm text-red-700 dark:text-red-300"
                    disabled={busy} onClick={() => void remove(note)}>Delete</button>}
                </div>
              </header>
              {note.body && <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{note.body}</p>}
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Updated {new Date(note.updatedAt).toLocaleString()}</p>
            </article>
          )}
        </AdminPanel>
      ))}
    </div>
  );
}
