/** Compatibility ports for existing products while their metering moves to PlatformSdk. */
export abstract class PlatformEmail {
  abstract isConfigured(): boolean;
  abstract assertConfigured(): void;
  abstract webUrl(): string;
  abstract sendText(to: string, subject: string, text: string, idempotencyKey?: string): Promise<void>;
  abstract sendWithAttachment(to: string, subject: string, text: string, attachment: {
    filename: string; content: Buffer;
  }): Promise<void>;
}

export abstract class PlatformAssets {
  abstract storeGeneratedAsset(orgId: string, userId: string, body: Buffer, mime: string, extension: string):
    Promise<{ storageKey: string; sizeBytes: number }>;
  abstract storeBrandingImage(orgId: string, userId: string, body: Buffer):
    Promise<{ storageKey: string; sizeBytes: number; mimeType: string }>;
  abstract readGeneratedAsset(storageKey: string): Promise<Buffer>;
  abstract deleteGeneratedAsset(storageKey: string): Promise<void>;
  abstract getGeneratedAssetUrl(storageKey: string, filename?: string): Promise<string>;
}

export abstract class PlatformDocumentExports {
  abstract queue(userId: string, orgId: string, html: string, format: 'docx' | 'pdf'): Promise<{ id: string }>;
  abstract getJobStatus(id: string, orgId: string, userId: string):
    Promise<{ status: string; errorMessage: string | null; progress: number }>;
  abstract getDownloadUrl(id: string, orgId: string, userId: string): Promise<string>;
}

export abstract class PlatformPlanAccess {
  abstract hasFeature(orgId: string, product: string, feature: string): Promise<boolean>;
  abstract assertFeature(orgId: string, product: string, feature: string, label: string, transaction?: unknown): Promise<unknown>;
  abstract assertCountBelowLimit(orgId: string, product: string, metric: string, count: number, label: string): Promise<unknown>;
  abstract consume(transaction: unknown, orgId: string, product: string, metric: string, label: string): Promise<unknown>;
  abstract summary(orgId: string, product: string): Promise<unknown>;
}

export abstract class PlatformFeatureQuery {
  abstract getFlags(): Record<string, boolean>;
}

export abstract class PlatformAnonymousClaim {
  abstract claim(cookies: Record<string, string> | undefined, userId: string, orgId: string): Promise<number>;
}
