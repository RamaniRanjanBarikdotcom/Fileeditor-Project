import type { JsonValue } from '@docconv/scraper-core';
import { isJsonObject } from '../safe-json';
import { schemaTerm } from '../values';

export type StructuredMethod = 'json-ld' | 'microdata' | 'rdfa';

/** One entity from any structured syntax, in a common shape. */
export interface SdNode {
  kind: 'node';
  types: string[];
  id?: string;
  props: Map<string, SdValue[]>;
  method: StructuredMethod;
  /** JSON path (JSON-LD) or CSS path (microdata, RDFa) of the entity. */
  locator: string;
  /** The JSON-LD object as published, for JSON paths. */
  raw?: JsonValue;
  /** A bare reference ({"@id": …}) not yet resolved. */
  reference?: boolean;
}

export type SdScalar = string | number | boolean;
export type SdValue = SdScalar | SdNode;

export function isNode(value: SdValue | undefined): value is SdNode {
  return typeof value === 'object' && value !== null && (value as SdNode).kind === 'node';
}

/** "schema:Product", "http://schema.org/Product" and "Product" are the same term. */
export function termOf(value: string): string {
  const trimmed = value.trim();
  const schema = schemaTerm(trimmed);
  if (schema !== trimmed) return schema;
  const prefixed = /^(?:schema|sdo|s):(\w+)$/i.exec(trimmed);
  if (prefixed) return prefixed[1]!;
  const hash = /^https?:\/\/[^#]+#(\w+)$/.exec(trimmed);
  return hash ? hash[1]! : trimmed;
}

/** A JSON path segment for a key, in the contract grammar where possible. */
export function pathKey(base: string, key: string): string {
  return /^[A-Za-z_][\w-]{0,63}$/.test(key) ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`;
}

/**
 * Converts a JSON-LD value into nodes and scalars, with bounded depth.
 * @value objects become their value; bare {"@id"} objects become references.
 */
export function fromJsonLd(value: JsonValue, locator: string, depth: number, maxDepth: number): SdValue[] {
  if (depth > maxDepth || value === null) return [];
  if (Array.isArray(value)) return value.slice(0, 500).flatMap((item, index) => fromJsonLd(item, `${locator}[${index}]`, depth + 1, maxDepth));
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return [value];
  if (!isJsonObject(value)) return [];
  if ('@value' in value) {
    const inner = value['@value'];
    return typeof inner === 'string' || typeof inner === 'number' || typeof inner === 'boolean' ? [inner] : [];
  }
  if ('@list' in value) return fromJsonLd(value['@list'] ?? null, `${locator}["@list"]`, depth + 1, maxDepth);
  const node: SdNode = { kind: 'node', types: [], props: new Map(), method: 'json-ld', locator, raw: value };
  const keys = Object.keys(value).filter((key) => key !== '@context');
  for (const key of keys) {
    const item = value[key]!;
    if (key === '@type') {
      node.types = (Array.isArray(item) ? item : [item]).filter((type): type is string => typeof type === 'string').map(termOf).slice(0, 10);
    } else if (key === '@id') {
      if (typeof item === 'string') node.id = item.slice(0, 500);
    } else if (key === '@graph') {
      node.props.set('@graph', fromJsonLd(item, `${locator}["@graph"]`, depth + 1, maxDepth));
    } else if (!key.startsWith('@')) {
      const values = fromJsonLd(item, pathKey(locator, key), depth + 1, maxDepth);
      if (values.length) node.props.set(termOf(key), values);
    }
  }
  if (node.id && !node.types.length && node.props.size === 0) node.reference = true;
  return [node];
}

/** Indexes nodes by @id (merging repeated definitions of one id) and resolves references. */
export class NodeIndex {
  private readonly byId = new Map<string, SdNode>();

  add(node: SdNode): void {
    if (!node.id || node.reference) return;
    const existing = this.byId.get(node.id);
    if (!existing) {
      this.byId.set(node.id, node);
      return;
    }
    // The same @id published twice describes one node (JSON-LD semantics).
    for (const type of node.types) if (!existing.types.includes(type)) existing.types.push(type);
    for (const [key, values] of node.props) if (!existing.props.has(key)) existing.props.set(key, values);
  }

  /** Every node reachable from these roots, depth-first, bounded. */
  collect(roots: SdValue[], limit = 5000): SdNode[] {
    const seen = new Set<SdNode>();
    const stack = [...roots].reverse();
    while (stack.length && seen.size < limit) {
      const value = stack.pop()!;
      if (!isNode(value) || seen.has(value)) continue;
      seen.add(value);
      this.add(value);
      for (const values of [...value.props.values()].reverse()) for (const item of [...values].reverse()) stack.push(item);
    }
    return [...seen];
  }

  resolve(value: SdValue): SdValue {
    if (isNode(value) && value.reference && value.id) return this.byId.get(value.id) ?? value;
    return value;
  }
}

/** The first value of a property path ("offers.price"), following references. */
export function propertyValues(node: SdNode, path: string, index: NodeIndex): SdValue[] {
  let current: SdValue[] = [node];
  for (const segment of path.split('.')) {
    const next: SdValue[] = [];
    for (const value of current) {
      const resolved = index.resolve(value);
      if (isNode(resolved)) next.push(...(resolved.props.get(segment) ?? []).map((item) => index.resolve(item)));
    }
    current = next;
    if (!current.length) break;
  }
  return current;
}
