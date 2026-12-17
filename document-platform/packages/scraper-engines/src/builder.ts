import {
  evidenceId, type EvidenceStatus, type ExtractionRecord, type JsonValue, type PageArtifact, type SourceEvidence,
} from '@docconv/scraper-core';
import { truncate } from './limits';

export type EvidenceMethod = SourceEvidence['method'];

export interface ValueSource {
  method: EvidenceMethod;
  /** Selector, JSON path or element the value came from. */
  locator?: string | null;
  /** The text as found, before normalisation. */
  raw?: string | null;
  note?: string;
  status?: Exclude<EvidenceStatus, 'missing' | 'verified'>;
}

/**
 * Builds records whose every value carries evidence pointing at the artifact and
 * its content hash. Nothing built here is ever `verified`.
 */
export class RecordBuilder {
  readonly records: ExtractionRecord[] = [];
  readonly evidence: SourceEvidence[] = [];
  private readonly ids = new Set<string>();

  constructor(private readonly engine: { id: string; version: string }, private readonly artifact: PageArtifact) {}

  /** Starts a record; ids are made unique by suffixing. */
  record(id: string, details: Pick<ExtractionRecord, 'group' | 'entityType' | 'sourceEntityId' | 'parentId'> = {}): RecordHandle {
    let unique = id.replace(/[^\w:.#/-]/g, '_').slice(0, 180);
    for (let suffix = 2; this.ids.has(unique); suffix++) unique = `${id.slice(0, 170)}~${suffix}`;
    this.ids.add(unique);
    const record: ExtractionRecord = {
      id: unique, targetUrl: this.artifact.finalUrl, ...stripUndefined(details),
      ...(details.sourceEntityId && { sourceEntityId: truncate(details.sourceEntityId, 500) }),
      ...(details.entityType && { entityType: truncate(details.entityType, 80) }),
      fields: {},
    };
    this.records.push(record);
    return new RecordHandle(record, this);
  }

  /** @internal */
  addEvidence(record: ExtractionRecord, field: string, status: EvidenceStatus, source: ValueSource | null, index?: number): string {
    const id = index === undefined ? evidenceId(record.id, field) : `${evidenceId(record.id, field)}#${index}`;
    this.evidence.push({
      id, recordId: record.id, field, status, engineId: this.engine.id, engineVersion: this.engine.version,
      method: source?.method ?? 'dom', sourceUrl: this.artifact.requestedUrl, finalUrl: this.artifact.finalUrl,
      retrievedAt: this.artifact.retrievedAt,
      ...(source?.locator && { locator: truncate(source.locator, 512) }),
      artifactRef: this.artifact.id, contentHash: this.artifact.contentHash,
      ...(source?.raw && { rawValue: truncate(source.raw, 2000) }),
      ...(source?.note && { note: truncate(source.note, 300) }),
    });
    return id;
  }

  /** Drops records that ended up with no fields. */
  result(): { records: ExtractionRecord[]; evidence: SourceEvidence[] } {
    const kept = this.records.filter((record) => Object.keys(record.fields).length > 0);
    const keptIds = new Set(kept.map((record) => record.id));
    return { records: kept, evidence: this.evidence.filter((item) => keptIds.has(item.recordId)) };
  }
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

export class RecordHandle {
  constructor(readonly record: ExtractionRecord, private readonly builder: RecordBuilder) {}

  get id(): string {
    return this.record.id;
  }

  /** Sets a value with one evidence item. Null or empty values are skipped (not recorded as found). */
  set(field: string, value: JsonValue | undefined, source: ValueSource): this {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return this;
    if (this.record.fields[field]) return this;
    const status = source.status ?? 'observed';
    const id = this.builder.addEvidence(this.record, field, status, source);
    this.record.fields[field] = { value, status, evidenceIds: [id] };
    return this;
  }

  /** Records that a requested field was looked for and not found. */
  missing(field: string, note?: string, locator?: string): this {
    if (this.record.fields[field]) return this;
    if (note || locator) {
      const id = this.builder.addEvidence(this.record, field, 'missing', { method: 'dom', ...(locator && { locator }), ...(note && { note }) });
      this.record.fields[field] = { value: null, status: 'missing', evidenceIds: [id] };
    } else {
      this.record.fields[field] = { value: null, status: 'missing', evidenceIds: [] };
    }
    return this;
  }

  /**
   * Several sources disagree: every candidate is kept with its own evidence and
   * the field is marked `conflict` instead of picking one.
   */
  conflict(field: string, candidates: Array<{ value: JsonValue; source: ValueSource }>): this {
    if (this.record.fields[field]) return this;
    const ids = candidates.map(({ source }, index) => this.builder.addEvidence(this.record, field, 'conflict', source, index));
    this.record.fields[field] = { value: candidates.map(({ value }) => value), status: 'conflict', evidenceIds: ids };
    return this;
  }

  has(field: string): boolean {
    return Boolean(this.record.fields[field]);
  }
}
