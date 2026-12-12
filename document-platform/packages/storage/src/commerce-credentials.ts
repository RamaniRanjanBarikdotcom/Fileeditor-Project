import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';

type Blob = { iv: string; tag: string; ciphertext: string };
type CredentialObjectStore = {
  upload(bucket: 'outputs', key: string, body: Buffer, contentType: string): Promise<void>;
  download(bucket: 'outputs', key: string): Promise<Readable>;
};

export type MarketplaceCredentials = { accessToken: string; refreshToken?: string; expiresAt?: string };

export function commerceMasterKey(env: Record<string, string | undefined> = process.env) {
  const encoded = env.COMMERCE_ENCRYPTION_KEY?.trim() ?? '';
  const value = Buffer.from(encoded, 'base64');
  if (value.length !== 32 || value.toString('base64') !== encoded) {
    throw new Error('COMMERCE_ENCRYPTION_KEY must be a Base64-encoded 32-byte key.');
  }
  if (['LICENSE_ENCRYPTION_KEY', 'BLOG_STUDIO_ENCRYPTION_KEY', 'JWT_SECRET', 'STORAGE_SECRET_KEY']
    .some((key) => env[key]?.trim() === encoded)) {
    throw new Error('COMMERCE_ENCRYPTION_KEY must be dedicated to commerce.');
  }
  return value;
}

function normalize(value: MarketplaceCredentials): MarketplaceCredentials {
  if (typeof value.accessToken !== 'string' || !value.accessToken || value.accessToken.length > 4096 ||
    value.refreshToken !== undefined && (typeof value.refreshToken !== 'string' || value.refreshToken.length > 4096) ||
    value.expiresAt !== undefined && (typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt)))) {
    throw new Error('Invalid marketplace credential fields.');
  }
  return { accessToken: value.accessToken,
    ...(value.refreshToken !== undefined && { refreshToken: value.refreshToken }),
    ...(value.expiresAt !== undefined && { expiresAt: new Date(value.expiresAt).toISOString() }) };
}

function seal(key: Buffer, plaintext: Buffer, aad: Buffer): Blob {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}

function open(key: Buffer, blob: Blob, aad: Buffer) {
  const iv = Buffer.from(blob.iv, 'base64');
  if (iv.length !== 12) throw new Error('Invalid nonce.');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(blob.ciphertext, 'base64')), decipher.final()]);
}

function prefix(orgId: string, connectionId: string) {
  if (!orgId || !connectionId) throw new Error('A tenant and store connection are required.');
  return `commerce-credentials/${encodeURIComponent(orgId)}/${encodeURIComponent(connectionId)}/`;
}

function associatedData(orgId: string, connectionId: string, ref: string, kind: 'key' | 'payload') {
  return Buffer.from(JSON.stringify(['commerce-credentials-v1', orgId, connectionId, ref, kind]));
}

export class CommerceCredentialVault {
  constructor(private readonly storage: CredentialObjectStore, private readonly masterKey: Buffer) {
    if (masterKey.length !== 32) throw new Error('Marketplace credential key must contain 32 bytes.');
  }

  async store(orgId: string, connectionId: string, credentials: MarketplaceCredentials) {
    const reference = prefix(orgId, connectionId) + randomUUID() + '.json';
    const raw = Buffer.from(JSON.stringify(normalize(credentials)));
    const key = randomBytes(32);
    try {
      const envelope = {
        version: 1,
        key: seal(this.masterKey, key, associatedData(orgId, connectionId, reference, 'key')),
        payload: seal(key, raw, associatedData(orgId, connectionId, reference, 'payload')),
      };
      await this.storage.upload('outputs', reference, Buffer.from(JSON.stringify(envelope)), 'application/json');
      return reference;
    } finally {
      key.fill(0);
      raw.fill(0);
    }
  }

  async load(orgId: string, connectionId: string, reference: string): Promise<MarketplaceCredentials> {
    const expected = prefix(orgId, connectionId);
    if (!reference.startsWith(expected) || !/^[a-f0-9-]{36}\.json$/.test(reference.slice(expected.length))) {
      throw new Error('Invalid marketplace credential reference.');
    }
    const source = await this.storage.download('outputs', reference);
    let size = 0;
    const bytes: Buffer[] = [];
    for await (const part of source) {
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
      size += chunk.length;
      if (size > 64 * 1024) throw new Error('Marketplace credential envelope exceeds the size limit.');
      bytes.push(chunk);
    }
    let key: Buffer | undefined;
    let raw: Buffer | undefined;
    try {
      const envelope = JSON.parse(Buffer.concat(bytes).toString('utf8')) as { version: number; key: Blob; payload: Blob };
      if (envelope.version !== 1) throw new Error('Invalid credential envelope version.');
      key = open(this.masterKey, envelope.key, associatedData(orgId, connectionId, reference, 'key'));
      raw = open(key, envelope.payload, associatedData(orgId, connectionId, reference, 'payload'));
      return normalize(JSON.parse(raw.toString('utf8')));
    } catch {
      throw new Error('Marketplace credential authentication failed.');
    } finally {
      key?.fill(0);
      raw?.fill(0);
    }
  }
}
