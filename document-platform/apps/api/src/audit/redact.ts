import { Prisma } from '@prisma/client';

const sensitiveField = /pass|secret|token|key|authorization|cookie|signature|iban|card|content|prompt|embedding|messages|invoiceLines|lineItems|html|^(?:file|document|body|output|payload|lines)$/i;
const catalogFields = new Set(['appKey', 'permissionKey', 'permissionKeys', 'roleKey', 'roleKeys', 'planKey']);

export function sanitizeAuditString(value: string): string {
  return value
    .replace(/\bBearer\s+\S+/gi, '[REDACTED]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[REDACTED]')
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[\w-]+\b/g, '[REDACTED]');
}

function sanitize(value: unknown, ancestors: Set<object>, depth = 0): Prisma.InputJsonValue | null {
  if (depth > 24) return null;
  if (typeof value === 'string') return sanitizeAuditString(value);
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (!value || typeof value !== 'object' || ancestors.has(value) || ArrayBuffer.isView(value)) return null;
  ancestors.add(value);
  const cleaned = Array.isArray(value)
    ? value.map((entry) => sanitize(entry, ancestors, depth + 1))
    : Object.fromEntries(Object.entries(value)
        .filter(([key, entry]) => (!sensitiveField.test(key) || catalogFields.has(key)) && entry !== undefined)
        .map(([key, entry]) => [key, sanitize(entry, ancestors, depth + 1)]));
  ancestors.delete(value);
  return cleaned;
}

export function redactAuditJson(value: unknown) {
  return value === undefined ? undefined : sanitize(value, new Set()) ?? Prisma.JsonNull;
}

export function safeAuditJson(value: unknown) {
  return sanitize(value, new Set());
}
