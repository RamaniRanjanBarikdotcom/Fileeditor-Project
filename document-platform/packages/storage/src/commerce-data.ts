export type CommerceResource = 'products' | 'inventory' | 'orders';
export type CommerceProductRecord = { externalId: string; title: string; sku?: string; updatedAt: string };
export type CommerceInventoryRecord = { externalProductId: string; locationId: string; quantity: number; capturedAt: string };
export type CommerceOrderLine = { externalProductId: string; qty: number; priceMinor: number; feeMinor: number };
export type CommerceOrderRecord = { externalId: string; orderedAt: string; status: string; currency: string; totalMinor: number; items: CommerceOrderLine[] };
type Records = { products: CommerceProductRecord; inventory: CommerceInventoryRecord; orders: CommerceOrderRecord };

function object(value: unknown) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid marketplace record.');
  return value as Record<string, unknown>;
}

function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[\w.:-]{1,160}$/.test(value)) throw new Error('Invalid marketplace record identifier.');
  return value;
}

function date(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid marketplace record timestamp.');
  return new Date(value).toISOString();
}

function number(value: unknown, minimum = 0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > 2_147_483_647) {
    throw new Error('Invalid marketplace quantity or amount.');
  }
  return value;
}

function product(raw: unknown): CommerceProductRecord {
  const row = object(raw);
  if (typeof row.title !== 'string' || row.title.length > 500) throw new Error('Invalid marketplace title.');
  return { externalId: identifier(row.externalId), title: row.title, updatedAt: date(row.updatedAt),
    ...(row.sku !== undefined && { sku: identifier(row.sku) }) };
}

function inventory(raw: unknown): CommerceInventoryRecord {
  const row = object(raw);
  return {
    externalProductId: identifier(row.externalProductId), locationId: identifier(row.locationId),
    quantity: number(row.quantity), capturedAt: date(row.capturedAt),
  };
}

function order(raw: unknown): CommerceOrderRecord {
  const row = object(raw);
  if (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency) || !Array.isArray(row.items) || row.items.length > 200) {
    throw new Error('Invalid marketplace currency or order lines.');
  }
  return {
    externalId: identifier(row.externalId), orderedAt: date(row.orderedAt), status: identifier(row.status),
    currency: row.currency, totalMinor: number(row.totalMinor),
    items: row.items.map((rawLine) => {
      const line = object(rawLine);
      return { externalProductId: identifier(line.externalProductId), qty: number(line.qty, 1),
        priceMinor: number(line.priceMinor), feeMinor: number(line.feeMinor) };
    }),
  };
}

const sanitize = { products: product, inventory, orders: order };

export function minimizeCommercePage<R extends CommerceResource>(resource: R, records: unknown[]): Records[R][] {
  if (!Array.isArray(records) || records.length > 200) throw new Error('Invalid marketplace page size.');
  return records.map((record) => sanitize[resource](record)) as Records[R][];
}
