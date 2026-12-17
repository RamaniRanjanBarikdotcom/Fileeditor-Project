import type { ExtractionRecord, JsonValue, RecordField, SourceEvidence } from './contracts';

export function evidenceId(recordId: string, field: string): string {
  return `${recordId}#${field}`;
}

/**
 * A record field backed by one evidence item, taking its status from the
 * evidence. Missing evidence yields a null value. Nothing is labelled
 * `verified` here: verification needs field-specific checks (Phase 05).
 */
export function fieldWithEvidence(value: JsonValue, evidence: SourceEvidence): RecordField {
  return { value: evidence.status === 'missing' ? null : value, status: evidence.status, evidenceIds: [evidence.id] };
}

/**
 * Problems with how records reference evidence: unknown ids, evidence for a
 * different record or field, or a status that disagrees with its evidence.
 */
export function evidenceIntegrityProblems(records: readonly ExtractionRecord[], evidence: readonly SourceEvidence[]): string[] {
  const byId = new Map(evidence.map((item) => [item.id, item]));
  const problems: string[] = [];
  if (byId.size !== evidence.length) problems.push('duplicate evidence ids');
  for (const record of records) {
    for (const [field, value] of Object.entries(record.fields)) {
      for (const id of value.evidenceIds) {
        const item = byId.get(id);
        if (!item) problems.push(`${record.id}.${field}: unknown evidence ${id}`);
        else if (item.recordId !== record.id || item.field !== field) problems.push(`${record.id}.${field}: evidence ${id} belongs to ${item.recordId}.${item.field}`);
        else if (item.status !== value.status) {
          problems.push(`${record.id}.${field}: status ${value.status} disagrees with evidence ${item.status}`);
        }
      }
      if (value.status !== 'missing' && value.evidenceIds.length === 0) problems.push(`${record.id}.${field}: value without evidence`);
    }
  }
  return problems;
}
