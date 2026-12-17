import type { JsonValue } from '@docconv/scraper-core';
import { LimitExceededError } from './limits';

/** Keys that could reach an object prototype if a consumer ever merged the value. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Nesting depth of a JSON text without parsing it (strings are skipped), so an
 * adversarial document is refused before JSON.parse can recurse into it.
 */
export function jsonNestingDepth(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charCodeAt(index);
    if (inString) {
      if (char === 92 /* \ */) index++;
      else if (char === 34 /* " */) inString = false;
      continue;
    }
    if (char === 34) inString = true;
    else if (char === 123 || char === 91) { depth++; if (depth > max) max = depth; }
    else if (char === 125 || char === 93) depth--;
  }
  return max;
}

/**
 * Parses untrusted JSON with JSON.parse only (never eval or Function), after size
 * and depth checks. Prototype-related keys are dropped, and objects are rebuilt
 * without a prototype chain to inherit from.
 */
export function parseJsonSafely(text: string, limits: { maxJsonChars: number; maxJsonDepth: number }): JsonValue {
  if (text.length > limits.maxJsonChars) throw new LimitExceededError('maxJsonChars', 'The JSON block is too large.');
  if (jsonNestingDepth(text) > limits.maxJsonDepth) throw new LimitExceededError('maxJsonDepth', 'The JSON block is nested too deeply.');
  const parsed: unknown = JSON.parse(text);
  return sanitizeJson(parsed, limits.maxJsonDepth);
}

/** Copies a parsed value into plain data: no forbidden keys, no non-finite numbers. */
export function sanitizeJson(value: unknown, maxDepth: number, depth = 0): JsonValue {
  if (depth > maxDepth) throw new LimitExceededError('maxJsonDepth', 'The JSON value is nested too deeply.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => sanitizeJson(item, maxDepth, depth + 1));
  if (typeof value === 'object') {
    const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const key of Object.keys(value as object)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      result[key] = sanitizeJson((value as Record<string, unknown>)[key], maxDepth, depth + 1);
    }
    return result;
  }
  return null;
}

/** Plain-object check that also accepts the prototype-less objects built above. */
export function isJsonObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Keys whose values are never reported from application state. */
const SENSITIVE_KEY = /(?:token|secret|password|passwd|api[-_]?key|apikey|auth(?!ors?(?![a-z]))|session|cookie|csrf|xsrf|credential|private[-_]?key|signature|bearer)/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/**
 * A copy with values under sensitive-looking keys replaced, for any output that
 * shows application state (which can embed session or CSRF tokens).
 */
export function redactSensitive(value: JsonValue, depth = 0): JsonValue {
  if (depth > 64) return null;
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, depth + 1));
  if (isJsonObject(value)) {
    const result: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(value)) result[key] = isSensitiveKey(key) ? '[redacted]' : redactSensitive(item, depth + 1);
    return result;
  }
  return value;
}

/** Strips the wrappers publishers put around inline JSON (HTML comments, CDATA). */
export function unwrapScriptJson(text: string): string {
  let body = text.trim();
  body = body.replace(/^<!--/, '').replace(/-->$/, '').trim();
  body = body.replace(/^\/\/\s*<!\[CDATA\[/, '').replace(/\/\/\s*\]\]>$/, '').trim();
  body = body.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
  return body;
}

/**
 * Evaluates the restricted JSON path grammar of the contract
 * (`$`, `.key`, `[n]`, `[*]`). Returns every match with its concrete path.
 */
export function evaluateJsonPath(root: JsonValue, path: string): Array<{ value: JsonValue; path: string }> {
  const steps = [...path.slice(1).matchAll(/\.([A-Za-z_][\w-]{0,63})|\[(\d{1,6})\]|\[(\*)\]/g)];
  let current: Array<{ value: JsonValue; path: string }> = [{ value: root, path: '$' }];
  for (const [, key, index, star] of steps) {
    const next: Array<{ value: JsonValue; path: string }> = [];
    for (const { value, path: at } of current) {
      if (key !== undefined) {
        if (isJsonObject(value) && Object.prototype.hasOwnProperty.call(value, key) && !FORBIDDEN_KEYS.has(key)) {
          next.push({ value: value[key]!, path: `${at}.${key}` });
        }
      } else if (index !== undefined) {
        if (Array.isArray(value) && Number(index) < value.length) next.push({ value: value[Number(index)]!, path: `${at}[${index}]` });
      } else if (star) {
        if (Array.isArray(value)) value.forEach((item, position) => next.push({ value: item, path: `${at}[${position}]` }));
      }
    }
    current = next.slice(0, 1000);
    if (!current.length) break;
  }
  return current;
}
