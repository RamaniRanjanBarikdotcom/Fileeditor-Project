import { z } from 'zod';
import { engineCapabilitySchema } from './capabilities';
import { extractionErrorSchema } from './errors';

/** Bump only with a migration path for stored or queued payloads. */
export const SCRAPER_CONTRACT_VERSION = 1 as const;

// ─── Primitives ──────────────────────────────────────────────────────────────

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string().max(100_000),
  z.array(jsonValueSchema).max(1000), z.record(z.string().max(200), jsonValueSchema),
]));

const identifier = z.string().regex(/^[a-z][a-z0-9-]{1,62}$/, 'Use lowercase letters, digits and dashes.');
const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'Use lowercase letters, digits and underscores.');
const opaqueId = z.string().min(1).max(200).regex(/^[\w:.#/-]+$/);
const isoDateTime = z.string().datetime({ offset: true });
const sha256 = z.string().regex(/^sha256:[0-9a-f]{64}$/);

/** Absolute http(s) URL without credentials. Network safety is enforced later, at connection time. */
export const httpUrlSchema = z.string().min(1).max(4096).superRefine((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter an absolute URL.' });
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Only HTTP and HTTPS URLs are supported.' });
  }
  if (url.username || url.password) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'URLs must not contain credentials.' });
  }
});

// ─── Targets ─────────────────────────────────────────────────────────────────

export const SOCIAL_PLATFORMS = [
  'x', 'facebook', 'instagram', 'linkedin', 'tiktok', 'youtube', 'reddit', 'threads', 'bluesky', 'mastodon', 'pinterest', 'snapchat',
] as const;
export const socialPlatformSchema = z.enum(SOCIAL_PLATFORMS);
export type SocialPlatform = z.infer<typeof socialPlatformSchema>;

export const extractionTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('url'), url: httpUrlSchema }).strict(),
  z.object({ kind: z.literal('document'), artifactId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('social'), platform: socialPlatformSchema, url: httpUrlSchema }).strict(),
  z.object({ kind: z.literal('api'), url: httpUrlSchema, format: z.enum(['json', 'xml']) }).strict(),
  z.object({ kind: z.literal('feed'), url: httpUrlSchema }).strict(),
]);
export type ExtractionTarget = z.infer<typeof extractionTargetSchema>;
export type TargetKind = ExtractionTarget['kind'];

export const TARGET_TYPES = [
  'generic-webpage', 'ecommerce-product', 'ecommerce-collection', 'article', 'social', 'api-endpoint', 'feed', 'document', 'unknown',
] as const;
export const targetTypeSchema = z.enum(TARGET_TYPES);
export type TargetType = z.infer<typeof targetTypeSchema>;

export const TARGET_POLICY_DECISIONS = ['allowed', 'connector-required', 'restricted', 'unsupported'] as const;
export const targetPolicySchema = z.enum(TARGET_POLICY_DECISIONS);
export type TargetPolicyDecision = z.infer<typeof targetPolicySchema>;

export const targetClassificationSchema = z.object({
  targetKind: z.enum(['url', 'document', 'social', 'api', 'feed']),
  type: targetTypeSchema,
  reason: z.string().max(300),
  /** What the classification is based on. URL patterns never prove page content. */
  evidence: z.array(z.object({
    source: z.enum(['known-host', 'url-pattern', 'file-extension', 'content-type', 'declared-kind']),
    detail: z.string().max(300),
  }).strict()).max(10),
  /**
   * declared: the requester stated the kind; known-host: the platform is known
   * from the host (the page content is still unverified); observed-metadata: a
   * permitted response header; pattern-only: URL shape only; unknown: no signal.
   */
  certainty: z.enum(['declared', 'known-host', 'observed-metadata', 'pattern-only', 'unknown']),
  /**
   * allowed: the generic engines may proceed. connector-required: only an engine with the
   * social-extraction capability for this platform may proceed (never a generic crawler).
   * restricted: the access policy forbids the target. unsupported: no engine type exists yet.
   */
  policy: targetPolicySchema,
  policyReason: z.string().max(300),
  platform: socialPlatformSchema.optional(),
  host: z.string().max(253).optional(),
}).strict();
export type TargetClassification = z.infer<typeof targetClassificationSchema>;

// ─── Fields and schemas (declarative only: no code, scripts or expressions) ──

/** A bounded CSS selector. It is data for a parser; it is never evaluated as code. */
export const cssSelectorSchema = z.string().min(1).max(512)
  .refine((value) => !/[{};`\\]/.test(value) && ![...value].some((char) => char.charCodeAt(0) < 0x20)
    && !/javascript:|expression\s*\(/i.test(value),
    'Selectors may not contain braces, semicolons, backticks, backslashes, control characters or script.');

/** `$`, `.name`, `[0]` and `[*]` segments only. */
export const jsonPathSchema = z.string().max(256)
  .regex(/^\$(?:\.[A-Za-z_][\w-]{0,63}|\[\d{1,6}\]|\[\*\])*$/, 'Use a simple JSON path such as $.offers[0].price.');

/** What a CSS field reads from each matched element. Values are data, never code. */
export const FIELD_EXTRACT_MODES = ['text', 'attribute', 'html', 'link', 'image', 'number', 'boolean'] as const;
export const fieldExtractModeSchema = z.enum(FIELD_EXTRACT_MODES);
export type FieldExtractMode = z.infer<typeof fieldExtractModeSchema>;

export const fieldSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('css'), selector: cssSelectorSchema,
    attribute: z.string().regex(/^[A-Za-z_:][\w:.-]{0,63}$/).optional(),
    /** Default text; `attribute` needs `attribute`. */
    extract: fieldExtractModeSchema.optional(),
    /** All matches (an array) instead of the first match. */
    multiple: z.boolean().optional(),
  }).strict(),
  z.object({ kind: z.literal('json-path'), path: jsonPathSchema }).strict(),
  z.object({ kind: z.literal('meta'), name: z.string().regex(/^[\w:.-]{1,100}$/) }).strict(),
]);
export type FieldSource = z.infer<typeof fieldSourceSchema>;

export const fieldDefinitionSchema = z.object({
  key: fieldKey,
  label: z.string().max(120).optional(),
  type: z.enum(['string', 'text', 'url', 'integer', 'number', 'boolean', 'date', 'currency']),
  required: z.boolean().default(false),
  source: fieldSourceSchema.optional(),
}).strict().refine((field) => field.source?.kind !== 'css' || field.source.extract !== 'attribute' || Boolean(field.source.attribute), {
  message: 'Attribute extraction needs an attribute name.', path: ['source', 'attribute'],
});
export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;

export const extractionSchemaSchema = z.object({
  id: identifier,
  version: z.number().int().min(1).max(100_000),
  fields: z.array(fieldDefinitionSchema).min(1).max(100),
  /** Each match is one record; CSS fields are then read inside it. Without it, the page is one record. */
  recordSelector: cssSelectorSchema.optional(),
  maxRecords: z.number().int().min(1).max(500).optional(),
}).strict().refine((schema) => new Set(schema.fields.map((field) => field.key)).size === schema.fields.length, {
  message: 'Field keys must be unique.', path: ['fields'],
});
export type ExtractionSchema = z.infer<typeof extractionSchemaSchema>;

// ─── Budgets ─────────────────────────────────────────────────────────────────

/** Hard bounds of the contract; administrators configure tighter limits. */
export const resourceBudgetSchema = z.object({
  maxPages: z.number().int().min(1).max(10_000),
  maxRequests: z.number().int().min(1).max(100_000),
  /** Longest chain of consecutive redirects followed for one address. */
  maxRedirects: z.number().int().min(0).max(20),
  maxDurationMs: z.number().int().min(1_000).max(86_400_000),
  maxResponseBytes: z.number().int().min(1_024).max(104_857_600),
  maxConcurrency: z.number().int().min(1).max(64),
  /** Minimum delay between requests to one host. Larger is stricter. */
  perHostDelayMs: z.number().int().min(0).max(600_000),
}).strict();
export type ResourceBudget = z.infer<typeof resourceBudgetSchema>;

export const requestedBudgetSchema = resourceBudgetSchema.partial().strict();
export type RequestedBudget = z.infer<typeof requestedBudgetSchema>;

// ─── Browser acquisition (Phase 03) ─────────────────────────────────────────

/**
 * How a page is acquired. auto: static HTTP first, the browser only when the static
 * result recommends rendering (and never after a policy stop); static: never a
 * browser; browser: always the browser, with no silent static fallback.
 */
export const ACQUISITION_MODES = ['auto', 'static', 'browser'] as const;
export const acquisitionModeSchema = z.enum(ACQUISITION_MODES);
export type AcquisitionMode = z.infer<typeof acquisitionModeSchema>;

/**
 * Typed, bounded, read-oriented browser interactions. There is no action that types
 * text, submits a form or runs code; a click on a submit control or a control whose
 * label names a purchase, post, delete or sign-in is refused, and the browser's
 * network layer refuses every request other than GET and HEAD.
 */
export const BROWSER_ACTION_TYPES = ['wait-for', 'scroll', 'infinite-scroll', 'load-more', 'paginate', 'expand', 'select'] as const;
export const browserActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('wait-for'), selector: cssSelectorSchema, timeoutMs: z.number().int().min(100).max(15_000).optional() }).strict(),
  z.object({ type: z.literal('scroll'), steps: z.number().int().min(1).max(20).optional() }).strict(),
  z.object({
    type: z.literal('infinite-scroll'), recordSelector: cssSelectorSchema, maxSteps: z.number().int().min(1).max(30).optional(),
    endSelector: cssSelectorSchema.optional(),
  }).strict(),
  z.object({
    type: z.literal('load-more'), selector: cssSelectorSchema, recordSelector: cssSelectorSchema.optional(),
    maxClicks: z.number().int().min(1).max(20).optional(),
  }).strict(),
  z.object({
    type: z.literal('paginate'), nextSelector: cssSelectorSchema, recordSelector: cssSelectorSchema,
    maxPages: z.number().int().min(2).max(10).optional(),
  }).strict(),
  z.object({ type: z.literal('expand'), selector: cssSelectorSchema, max: z.number().int().min(1).max(20).optional() }).strict(),
  z.object({ type: z.literal('select'), selector: cssSelectorSchema, value: z.string().max(200) }).strict(),
]);
export type BrowserAction = z.infer<typeof browserActionSchema>;

export const browserOptionsSchema = z.object({
  /** Readiness: wait until this selector holds real (non-placeholder) content. */
  waitFor: cssSelectorSchema.optional(),
  readinessTimeoutMs: z.number().int().min(1_000).max(30_000).optional(),
  actions: z.array(browserActionSchema).max(10).optional(),
  /** A viewport screenshot stored with the job as evidence (off by default). */
  screenshot: z.boolean().optional(),
  /** Keep the page's own JSON data responses (bounded) for structured extraction. */
  observeResponses: z.boolean().optional(),
  /** Images are not fetched unless asked for (they are rarely needed to read a page). */
  loadImages: z.boolean().optional(),
}).strict();
export type BrowserOptions = z.infer<typeof browserOptionsSchema>;

/** Hard bounds for one browser render; the worker asks the browser service for less. */
export const browserRenderLimitsSchema = z.object({
  timeoutMs: z.number().int().min(5_000).max(120_000),
  maxRequests: z.number().int().min(1).max(500),
  maxBytes: z.number().int().min(65_536).max(33_554_432),
  maxRedirects: z.number().int().min(0).max(20),
  maxResponseBytes: z.number().int().min(1_024).max(2 * 1024 * 1024),
}).strict();
export type BrowserRenderLimits = z.infer<typeof browserRenderLimitsSchema>;

// ─── Requests ────────────────────────────────────────────────────────────────

export const EXTRACTION_MODES = ['crawl', 'extract', 'preview'] as const;
/** What an extract-mode run returns besides the requested fields. */
export const EXTRACTION_SECTIONS = ['metadata', 'structured-data', 'article', 'tables', 'links', 'images', 'headings', 'forms'] as const;
export type ExtractionSection = typeof EXTRACTION_SECTIONS[number];
export const extractionModeSchema = z.enum(EXTRACTION_MODES);
export type ExtractionMode = z.infer<typeof extractionModeSchema>;

/**
 * A user-supplied request. Tenant, user, roles and administrator limits are
 * deliberately absent; they come from the server-built {@link JobContext}.
 * `.strict()` rejects any attempt to supply them.
 */
export const extractionRequestSchema = z.object({
  contractVersion: z.literal(SCRAPER_CONTRACT_VERSION),
  mode: extractionModeSchema,
  targets: z.array(extractionTargetSchema).min(1).max(100),
  schema: extractionSchemaSchema.optional(),
  enginePreferences: z.object({
    preferred: z.array(identifier).max(10).optional(),
    excluded: z.array(identifier).max(10).optional(),
  }).strict().optional(),
  pagination: z.object({
    strategy: z.enum(['none', 'links', 'next-link', 'infinite-scroll']),
    maxPages: z.number().int().min(1).max(10_000).optional(),
  }).strict().optional(),
  budget: requestedBudgetSchema.optional(),
  evidence: z.object({ required: z.boolean() }).strict().optional(),
  output: z.object({ formats: z.array(z.enum(['csv', 'json', 'xlsx'])).min(1).max(3) }).strict().optional(),
  /** Reference to a stored, authorized session. Credentials never travel in requests. */
  session: z.object({ sessionRef: z.string().uuid() }).strict().optional(),
  /** Extract-mode sections; default: all that apply. */
  include: z.array(z.enum(EXTRACTION_SECTIONS)).min(1).max(EXTRACTION_SECTIONS.length).optional(),
  /** Report candidate fields found without a schema (deterministic; no AI). */
  discover: z.boolean().optional(),
  /** Extract mode: how the page is acquired (default auto). */
  acquisition: acquisitionModeSchema.optional(),
  /** Extract mode: browser settings, used when the browser acquires the page. */
  browser: browserOptionsSchema.optional(),
}).strict();
export type ExtractionRequest = z.infer<typeof extractionRequestSchema>;

// ─── Server-side context ─────────────────────────────────────────────────────

export const jobContextSchema = z.object({
  orgId: z.string().min(1).max(100),
  userId: z.string().min(1).max(100).optional(),
  roles: z.array(z.string().max(40)).max(10),
  jobId: z.string().min(1).max(100),
  correlationId: z.string().min(1).max(100),
  requestedAt: isoDateTime,
}).strict();
export type JobContext = z.infer<typeof jobContextSchema>;

export const accessPolicySchema = z.object({
  policyVersion: z.string().min(1).max(80),
  /** The policy version the workspace accepted, or null. */
  acceptedVersion: z.string().max(80).nullable(),
  robots: z.literal('respect'),
  stopOnChallenge: z.literal(true),
  stopOnAuthorizationRequired: z.literal(true),
  /**
   * Platforms that may only be reached through an approved connector. A social host is never
   * sent to a generic crawler, whether or not it is listed here.
   */
  connectorOnlyPlatforms: z.array(socialPlatformSchema),
  /** Platforms the operator forbids entirely, even through a connector (POLICY_RESTRICTED). */
  blockedPlatforms: z.array(socialPlatformSchema),
}).strict();
export type AccessPolicy = z.infer<typeof accessPolicySchema>;

/** What the worker sends the isolated browser service for one page. */
export const browserRenderTaskSchema = z.object({
  url: httpUrlSchema,
  orgId: z.string().min(1).max(100),
  taskId: z.string().min(1).max(100),
  policy: accessPolicySchema,
  options: browserOptionsSchema,
  limits: browserRenderLimitsSchema,
}).strict();
export type BrowserRenderTask = z.infer<typeof browserRenderTaskSchema>;

// ─── Page artifacts ──────────────────────────────────────────────────────────

/** What acquired bytes are. Recognising a kind does not mean an engine reads it. */
export const CONTENT_KINDS = ['html', 'json', 'xml', 'feed', 'text', 'document', 'image', 'binary', 'unknown'] as const;
export const contentKindSchema = z.enum(CONTENT_KINDS);
export type ContentKind = z.infer<typeof contentKindSchema>;

/** Response headers an artifact may keep. Cookies and credentials are never among them. */
export const SAFE_RESPONSE_HEADERS = ['content-type', 'content-language', 'content-length', 'last-modified', 'etag', 'x-robots-tag'] as const;

/**
 * One acquired response, shared by every extraction engine of a run so the
 * page is fetched once. Decoded text only for text kinds; never headers
 * outside {@link SAFE_RESPONSE_HEADERS}.
 */
export const pageArtifactSchema = z.object({
  id: opaqueId,
  requestedUrl: httpUrlSchema,
  finalUrl: httpUrlSchema,
  status: z.number().int().min(100).max(599),
  headers: z.object(Object.fromEntries(SAFE_RESPONSE_HEADERS.map((name) => [name, z.string().max(1000).optional()])) as
    Record<typeof SAFE_RESPONSE_HEADERS[number], z.ZodOptional<z.ZodString>>).strict(),
  mediaType: z.string().max(100),
  contentKind: contentKindSchema,
  charset: z.string().max(40).nullable(),
  charsetSource: z.enum(['bom', 'header', 'meta', 'xml-declaration', 'default', 'not-applicable']),
  retrievedAt: isoDateTime,
  byteLength: z.number().int().min(0),
  /** Decoded text for html, json, xml, feed and text kinds; empty otherwise. */
  content: z.string().max(16_777_216),
  contentHash: sha256,
  acquisitionEngineId: identifier,
  acquisitionEngineVersion: z.string().max(40),
  redirects: z.array(z.object({ from: httpUrlSchema, to: httpUrlSchema, status: z.number().int().min(300).max(399) }).strict()).max(20),
  policyDecision: targetPolicySchema,
  /** Set when a browser produced the content: what ran and how the page was judged ready. */
  rendering: z.lazy(() => browserRenderingSchema).optional(),
  /**
   * Set on a stored copy that differs from what was acquired (SD-043): `content` is then the
   * minimized copy, while `contentHash` and `byteLength` above stay those of the acquired
   * source that extraction read and evidence cites.
   */
  stored: z.object({
    contentHash: sha256,
    byteLength: z.number().int().min(0),
    minimization: z.literal('in-place'),
    emptiedScripts: z.number().int().min(0),
    redactedDataBlocks: z.number().int().min(0),
    clearedValues: z.number().int().min(0),
  }).strict().optional(),
}).strict();
export type PageArtifact = z.infer<typeof pageArtifactSchema>;

// ─── Engines ─────────────────────────────────────────────────────────────────

export const engineDefinitionSchema = z.object({
  id: identifier,
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  description: z.string().max(300),
  capabilities: z.array(engineCapabilitySchema).min(1),
  targetKinds: z.array(z.enum(['url', 'document', 'social', 'api', 'feed'])).min(1),
  modes: z.array(extractionModeSchema).min(1),
  /** Fields this engine can produce, or empty if it follows the request schema. */
  fields: z.array(fieldKey).max(100),
  /**
   * complete (default, e.g. PLAN K): fetches and interprets in one step.
   * acquisition: produces a PageArtifact. extraction: reads a PageArtifact and never fetches.
   */
  stage: z.enum(['complete', 'acquisition', 'extraction']).optional(),
  /** Extraction engines: the artifact kinds they read. */
  contentKinds: z.array(z.enum(CONTENT_KINDS)).max(CONTENT_KINDS.length).optional(),
}).strict();
export type EngineDefinition = z.infer<typeof engineDefinitionSchema>;
export type EngineStage = NonNullable<EngineDefinition['stage']>;

// ─── Evidence, records and results ───────────────────────────────────────────

export const EVIDENCE_STATUSES = ['observed', 'verified', 'conflict', 'missing', 'invalid', 'restricted', 'unsupported'] as const;
export const evidenceStatusSchema = z.enum(EVIDENCE_STATUSES);
export type EvidenceStatus = z.infer<typeof evidenceStatusSchema>;

export const sourceEvidenceSchema = z.object({
  id: opaqueId,
  recordId: opaqueId,
  field: fieldKey,
  status: evidenceStatusSchema,
  engineId: identifier,
  engineVersion: z.string().max(40),
  method: z.enum(['http', 'html-css', 'json-ld', 'json-path', 'meta', 'dom', 'api', 'document', 'ocr', 'archive', 'microdata', 'rdfa', 'embedded-json']),
  sourceUrl: httpUrlSchema.optional(),
  finalUrl: httpUrlSchema.optional(),
  retrievedAt: isoDateTime.optional(),
  /** CSS selector, JSON path or protocol element the value came from. */
  locator: z.string().max(512).optional(),
  /** Stored artifact (e.g. a snapshot). Null when the source was not retained. */
  artifactRef: z.string().max(500).nullable(),
  contentHash: sha256.optional(),
  /** The value as found in the source, before normalisation (bounded). */
  rawValue: z.string().max(2000).optional(),
  note: z.string().max(300).optional(),
}).strict();
export type SourceEvidence = z.infer<typeof sourceEvidenceSchema>;

export const fieldCandidateSchema = z.object({
  recordId: opaqueId,
  field: fieldKey,
  value: jsonValueSchema,
  evidenceIds: z.array(opaqueId).min(1),
  engineId: identifier,
  extractorVersion: z.string().max(40),
}).strict();
export type FieldCandidate = z.infer<typeof fieldCandidateSchema>;

export const recordFieldSchema = z.object({
  value: jsonValueSchema,
  status: evidenceStatusSchema,
  evidenceIds: z.array(opaqueId),
}).strict().refine((field) => field.status !== 'missing' || field.value === null, {
  message: 'A missing field has no value.',
});
export type RecordField = z.infer<typeof recordFieldSchema>;

export const extractionRecordSchema = z.object({
  id: opaqueId,
  targetUrl: httpUrlSchema.optional(),
  /** custom, product, offer, article, metadata, table, link, image, … */
  group: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).optional(),
  /** schema.org or source type, as found (e.g. Product, Offer). */
  entityType: z.string().max(80).optional(),
  /** The source's own identity for the entity (@id, sku, itemid), as found. */
  sourceEntityId: z.string().max(500).optional(),
  /** The record this one belongs to (e.g. an offer of a product). */
  parentId: opaqueId.optional(),
  fields: z.record(fieldKey, recordFieldSchema),
}).strict();
export type ExtractionRecord = z.infer<typeof extractionRecordSchema>;

export const extractionWarningSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/),
  message: z.string().max(300),
}).strict();
export type ExtractionWarning = z.infer<typeof extractionWarningSchema>;

export const DISCOVERY_SOURCES = ['structured-data', 'metadata', 'semantic-html', 'label-value', 'definition-list', 'table', 'repeated-structure'] as const;
export const discoveredFieldSchema = z.object({
  key: fieldKey,
  label: z.string().max(120),
  source: z.enum(DISCOVERY_SOURCES),
  reason: z.string().max(300),
  /** Bounded sample of the value found. */
  sample: z.string().max(300),
  locator: z.string().max(512),
  /** A field definition that reproduces it, when one exists. */
  suggested: fieldDefinitionSchema.optional(),
}).strict();
export type DiscoveredField = z.infer<typeof discoveredFieldSchema>;

/** Static extraction assessment and the routing hint for Phase 03 (no browser runs in Phase 02). */
export const RENDERING_ASSESSMENTS = ['static-complete', 'static-partial', 'dynamic-recommended', 'unsupported', 'restricted', 'failed'] as const;
export const renderingDiagnosticsSchema = z.object({
  assessment: z.enum(RENDERING_ASSESSMENTS),
  /** browser-rendering: a later phase may route this target to an engine with dynamic-rendering. */
  recommendation: z.enum(['none', 'browser-rendering']),
  signals: z.array(z.object({ code: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), detail: z.string().max(300) }).strict()).max(20),
  missingRequiredFields: z.array(fieldKey).max(100),
}).strict();
export type RenderingDiagnostics = z.infer<typeof renderingDiagnosticsSchema>;

/** What a browser acquisition did: provider, readiness, network policy outcomes, interactions. */
export const browserRenderingSchema = z.object({
  provider: z.enum(['playwright-chromium', 'puppeteer-chromium']),
  browserVersion: z.string().max(80),
  headless: z.boolean(),
  readiness: z.object({
    ready: z.boolean(),
    basis: z.enum(['selector', 'settled', 'timeout', 'stopped']),
    waitedMs: z.number().int().min(0),
    placeholderSeen: z.boolean(),
  }).strict(),
  network: z.object({
    requests: z.number().int().min(0),
    fulfilled: z.number().int().min(0),
    bytes: z.number().int().min(0),
    redirects: z.number().int().min(0),
    blocked: z.record(z.string().regex(/^[A-Z_]{2,40}$/), z.number().int().min(0)),
    webSockets: z.number().int().min(0),
    downloads: z.number().int().min(0),
    popups: z.number().int().min(0),
  }).strict(),
  snapshot: z.object({
    truncated: z.boolean(),
    shadowRoots: z.number().int().min(0),
    framesInlined: z.number().int().min(0),
    framesSkipped: z.number().int().min(0),
    observedResponses: z.number().int().min(0),
    collectedRecords: z.number().int().min(0),
  }).strict(),
  actions: z.array(z.object({
    type: z.enum(BROWSER_ACTION_TYPES),
    status: z.enum(['done', 'stopped', 'refused', 'failed']),
    steps: z.number().int().min(0),
    stopReason: z.string().max(60),
    records: z.number().int().min(0).optional(),
  }).strict()).max(10),
  screenshot: z.boolean(),
  durationMs: z.number().int().min(0),
}).strict();
export type BrowserRendering = z.infer<typeof browserRenderingSchema>;

/** An artifact as reported in results: everything but its content. */
export const artifactSummarySchema = pageArtifactSchema.omit({ content: true });
export type ArtifactSummary = z.infer<typeof artifactSummarySchema>;

export const RUN_OUTCOMES = ['success', 'partial', 'restricted', 'unsupported', 'failed', 'cancelled'] as const;
export const runOutcomeSchema = z.enum(RUN_OUTCOMES);
export type RunOutcome = z.infer<typeof runOutcomeSchema>;

/** How the page was acquired: the requested mode and each attempt, in order. */
export const routingDiagnosticsSchema = z.object({
  mode: acquisitionModeSchema,
  escalated: z.boolean(),
  reason: z.string().max(300),
  attempts: z.array(z.object({
    engineId: identifier,
    outcome: runOutcomeSchema,
    assessment: z.enum(RENDERING_ASSESSMENTS).optional(),
    artifactId: opaqueId.optional(),
    records: z.number().int().min(0),
    missingRequiredFields: z.array(fieldKey).max(100),
    used: z.boolean(),
  }).strict()).max(3),
}).strict();
export type RoutingDiagnostics = z.infer<typeof routingDiagnosticsSchema>;

export const resourceUsageSchema = z.object({
  requests: z.number().int().min(0),
  bytes: z.number().int().min(0),
  pages: z.number().int().min(0),
  redirects: z.number().int().min(0),
  durationMs: z.number().int().min(0),
}).strict();
export type ResourceUsage = z.infer<typeof resourceUsageSchema>;

export const engineExecutionResultSchema = z.object({
  engineId: identifier,
  engineVersion: z.string().max(40),
  outcome: runOutcomeSchema,
  records: z.array(extractionRecordSchema),
  evidence: z.array(sourceEvidenceSchema),
  warnings: z.array(extractionWarningSchema),
  errors: z.array(extractionErrorSchema),
  usage: resourceUsageSchema,
  discoveredFields: z.array(discoveredFieldSchema).max(200).optional(),
  rendering: renderingDiagnosticsSchema.optional(),
  artifacts: z.array(artifactSummarySchema).max(20).optional(),
  /** Engines that ran, in order (pipelines run several). */
  engines: z.array(z.object({ id: identifier, version: z.string().max(40), stage: z.enum(['complete', 'acquisition', 'extraction']) }).strict()).max(20).optional(),
  routing: routingDiagnosticsSchema.optional(),
}).strict();
export type EngineExecutionResult = z.infer<typeof engineExecutionResultSchema>;

export const executionDiagnosticsSchema = z.object({
  correlationId: z.string().max(100),
  jobId: z.string().max(100).optional(),
  /** Redacted; see redactUrl. */
  target: z.string().max(4096).optional(),
  classification: targetTypeSchema.optional(),
  policyDecision: targetPolicySchema.optional(),
  engineId: identifier.optional(),
  selectionReason: z.string().max(300).optional(),
  outcome: runOutcomeSchema,
  errorCode: z.string().max(60).optional(),
  retryable: z.boolean().optional(),
  durationMs: z.number().int().min(0),
  usage: resourceUsageSchema.optional(),
}).strict();
export type ExecutionDiagnostics = z.infer<typeof executionDiagnosticsSchema>;

export const extractionResultSchema = z.object({
  contractVersion: z.literal(SCRAPER_CONTRACT_VERSION),
  jobId: z.string().max(100).optional(),
  outcome: runOutcomeSchema,
  records: z.array(extractionRecordSchema),
  evidence: z.array(sourceEvidenceSchema),
  warnings: z.array(extractionWarningSchema),
  errors: z.array(extractionErrorSchema),
  diagnostics: executionDiagnosticsSchema,
  discoveredFields: z.array(discoveredFieldSchema).max(200).optional(),
  rendering: renderingDiagnosticsSchema.optional(),
  artifacts: z.array(artifactSummarySchema).max(20).optional(),
  engines: z.array(z.object({ id: identifier, version: z.string().max(40), stage: z.enum(['complete', 'acquisition', 'extraction']) }).strict()).max(20).optional(),
  routing: routingDiagnosticsSchema.optional(),
}).strict();
export type ExtractionResult = z.infer<typeof extractionResultSchema>;

/** Parses a request; throws ZodError with field paths on failure. */
export function parseExtractionRequest(input: unknown): ExtractionRequest {
  return extractionRequestSchema.parse(input);
}

/**
 * What the browser service returns for one render. The service runs untrusted pages, so
 * the worker validates its answer like any other input before building an artifact.
 */
export const browserRenderResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    finalUrl: httpUrlSchema,
    status: z.number().int().min(100).max(599),
    contentType: z.string().max(200),
    challenge: z.boolean(),
    html: z.string().max(8_000_000),
    redirects: z.array(z.object({ from: z.string().max(4096), to: z.string().max(4096), status: z.number().int().min(300).max(399) }).strict()).max(20),
    rendering: browserRenderingSchema,
    screenshotBase64: z.string().max(4_200_000).optional(),
  }).strict(),
  z.object({ ok: z.literal(false), code: z.string().regex(/^[A-Z_]{2,40}$/), rendering: browserRenderingSchema.optional() }).strict(),
]);
export type BrowserRenderResult = z.infer<typeof browserRenderResultSchema>;
