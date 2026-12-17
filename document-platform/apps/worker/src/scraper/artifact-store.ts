import { createHash } from 'node:crypto';
import type { PageArtifact } from '@docconv/scraper-core';
import { BROWSER_ENGINE_ID } from './browser-engine';
import { minimizeStoredHtml } from './browser/minimize';

/**
 * The artifact as it is written to storage (SD-043). A rendered snapshot was minimized
 * before extraction and is stored as read. A page acquired as served (static HTTP) was
 * extracted from the full source in memory; its stored copy is minimized in place, and the
 * artifact records both identities: `contentHash`/`byteLength` of the acquired source and
 * `stored` for the copy. Other content kinds (JSON, XML, feeds, text) are stored as read.
 * A page that cannot be minimized is not stored at all rather than stored unreduced.
 */
export function storedArtifact(artifact: PageArtifact): PageArtifact | null {
  if (artifact.acquisitionEngineId === BROWSER_ENGINE_ID || artifact.contentKind !== 'html' || !artifact.content) return artifact;
  let minimized: ReturnType<typeof minimizeStoredHtml>;
  try {
    minimized = minimizeStoredHtml(artifact.content, artifact.finalUrl);
  } catch {
    return null;
  }
  const bytes = Buffer.from(minimized.html, 'utf8');
  return {
    ...artifact, content: minimized.html,
    stored: {
      contentHash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, byteLength: bytes.length, minimization: 'in-place',
      emptiedScripts: minimized.report.removedScripts, redactedDataBlocks: minimized.report.redactedJsonBlocks,
      clearedValues: minimized.report.clearedValues,
    },
  };
}
