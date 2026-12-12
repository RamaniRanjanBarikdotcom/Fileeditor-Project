import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { createStorageConfig, minimizeCommercePage, StorageClient, type CommerceResource } from '@docconv/storage';

export class CommerceStorage {
  private readonly storage: StorageClient;

  constructor() {
    const bucket = process.env.COMMERCE_RAW_BUCKET;
    if (!bucket) throw new Error('A private commerce storage bucket is required.');
    this.storage = new StorageClient(createStorageConfig({ ...process.env, STORAGE_BUCKET_OUTPUTS: bucket }));
  }

  async storeRaw(orgId: string, connectionId: string, resource: CommerceResource, records: unknown[], date = new Date(), signal?: AbortSignal) {
    const body = Buffer.from(JSON.stringify(minimizeCommercePage(resource, records)));
    const digest = createHash('sha256').update(body).digest('hex');
    const prefix = [orgId, connectionId, date.toISOString().slice(0, 10), resource].map(encodeURIComponent).join('/');
    const key = `commerce-raw/${prefix}/${digest}.json`;
    await this.storage.upload('outputs', key, body, 'application/json', undefined, signal);
    return key;
  }

  async archive(orgId: string, resource: string, month: Date, rows: Readable) {
    const key = `commerce-archive/${encodeURIComponent(orgId)}/${month.toISOString().slice(0, 7)}/${encodeURIComponent(resource)}.ndjson`;
    await this.storage.upload('outputs', key, rows, 'application/x-ndjson');
    return key;
  }
}
