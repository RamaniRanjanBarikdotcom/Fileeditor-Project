import type { EngineCapability } from './capabilities';
import { resolveBudget } from './budget';
import { classifyTarget } from './classify';
import {
  engineExecutionResultSchema, extractionRequestSchema, jobContextSchema, type AccessPolicy, type AcquisitionMode, type EngineExecutionResult,
  type ExecutionDiagnostics, type ExtractionMode, type ExtractionRequest, type ExtractionResult,
  type ExtractionTarget, type ExtractionWarning, type JobContext, type ResourceBudget, type TargetClassification,
  SCRAPER_CONTRACT_VERSION,
} from './contracts';
import { isCompleteEngine, type EngineContext, type EngineRegistry } from './engine';
import { executePipeline, planPipeline } from './pipeline';
import { ScraperError, type ExtractionError, type ScraperErrorCode } from './errors';
import { evidenceIntegrityProblems } from './evidence';
import { redactUrl } from './redact';

export interface PlanningInput {
  registry: EngineRegistry;
  /** Built by the server from the authenticated principal and stored job. */
  job: JobContext;
  policy: AccessPolicy;
  /** Administrator limits; the request can only narrow them. */
  adminBudget: ResourceBudget;
  /** Permitted metadata already known about the target (never fetched by the planner). */
  contentType?: string;
}

export interface ReadyPlan {
  status: 'ready';
  request: ExtractionRequest;
  target: ExtractionTarget;
  mode: ExtractionMode;
  classification: TargetClassification;
  engineId: string;
  engineVersion: string;
  selectionReason: string;
  requiredCapabilities: EngineCapability[];
  budget: ResourceBudget;
  warnings: ExtractionWarning[];
  /**
   * Set for a pipeline: `engineId` is then the acquisition engine, which fetches once, and
   * these extraction engines read its artifact in order. Absent for complete engines (PLAN K).
   */
  pipeline?: { extractionEngines: Array<{ id: string; version: string }> };
  /**
   * Pipelines only: the acquisition mode asked for and, in automatic mode, the browser
   * engine the pipeline may escalate to once when the static result shows the page
   * needs rendering (SD-039).
   */
  routing?: { mode: AcquisitionMode; escalation?: { engineId: string; engineVersion: string } };
}

export interface RejectedPlan {
  status: 'rejected';
  error: ExtractionError;
  outcome: 'restricted' | 'unsupported' | 'failed';
  classification?: TargetClassification;
  missingCapabilities?: EngineCapability[];
  warnings: ExtractionWarning[];
}

export type ExecutionPlan = ReadyPlan | RejectedPlan;

const OUTCOME_FOR: Partial<Record<ScraperErrorCode, RejectedPlan['outcome']>> = {
  POLICY_RESTRICTED: 'restricted',
  ROBOTS_RESTRICTED: 'restricted',
  AUTHORIZATION_REQUIRED: 'restricted',
  UNSUPPORTED_TARGET: 'unsupported',
  CAPABILITY_UNAVAILABLE: 'unsupported',
  CONNECTOR_UNAVAILABLE: 'unsupported',
};

function reject(code: ScraperErrorCode, job: JobContext, details: Omit<RejectedPlan, 'status' | 'error' | 'outcome' | 'warnings'> & {
  warnings?: ExtractionWarning[]; legacyCode?: string;
} = {}): RejectedPlan {
  const { warnings = [], legacyCode, ...rest } = details;
  return { status: 'rejected', error: new ScraperError(code, legacyCode).toJSON(job.correlationId),
    outcome: OUTCOME_FOR[code] ?? 'failed', warnings, ...rest };
}

/** True when the request sets any browser option. */
export function browserOptionsRequested(request: ExtractionRequest): boolean {
  const options = request.browser;
  return !!options && (options.waitFor !== undefined || options.readinessTimeoutMs !== undefined || (options.actions?.length ?? 0) > 0
    || options.screenshot === true || options.observeResponses === true || options.loadImages === true);
}

/**
 * Whether the page is acquired by a browser from the start: browser mode, or automatic
 * mode with browser settings (they mean nothing without one) or infinite-scroll pagination.
 * Crawls never use a browser.
 */
export function rendersInBrowser(request: ExtractionRequest): boolean {
  if (request.mode === 'crawl') return false;
  const mode = request.acquisition ?? 'auto';
  if (mode === 'browser') return true;
  if (mode === 'static') return false;
  return browserOptionsRequested(request) || request.pagination?.strategy === 'infinite-scroll';
}

/**
 * Capabilities a request needs, derived only from declared, validated request fields
 * and the target's classification. A connector-required target needs a connector
 * (social-extraction), never the generic HTTP/HTML capabilities.
 */
export function requiredCapabilities(request: ExtractionRequest, classification?: TargetClassification): EngineCapability[] {
  if (classification?.policy === 'connector-required') {
    const connector = new Set<EngineCapability>(['social-extraction']);
    if (request.evidence?.required) connector.add('source-evidence');
    if (request.session) connector.add('authorized-session');
    return [...connector];
  }
  const browser = rendersInBrowser(request);
  const required = new Set<EngineCapability>([browser ? 'dynamic-rendering' : 'http-acquisition', 'static-html-extraction']);
  if (browser) {
    if (request.browser?.screenshot) required.add('screenshot-capture');
    if (request.browser?.observeResponses) required.add('network-response-observation');
    if (request.browser?.actions?.some((action) => action.type === 'infinite-scroll')) required.add('infinite-scroll');
  }
  if (request.mode === 'crawl') required.add('link-discovery');
  for (const field of request.schema?.fields ?? []) {
    if (field.source?.kind === 'json-path') required.add('structured-data-extraction');
  }
  if (request.pagination?.strategy === 'next-link') required.add('pagination');
  if (request.pagination?.strategy === 'infinite-scroll') {
    required.add('infinite-scroll');
    required.add('dynamic-rendering');
  }
  if (request.evidence?.required) required.add('source-evidence');
  if (request.session) required.add('authorized-session');
  return [...required];
}

/**
 * Deterministic planning. Never selects an unregistered, disabled or
 * unavailable engine, and never turns a policy refusal into a fallback.
 */
export async function planExtraction(input: unknown, planning: PlanningInput): Promise<ExecutionPlan> {
  const job = jobContextSchema.parse(planning.job);
  const parsed = extractionRequestSchema.safeParse(input);
  if (!parsed.success) {
    return reject('INVALID_REQUEST', job, { warnings: parsed.error.issues.slice(0, 5).map((issue) => ({
      code: 'INVALID_FIELD', message: `${issue.path.join('.') || 'request'}: ${issue.message}`.slice(0, 300),
    })) });
  }
  const request = parsed.data;
  const acquisition: AcquisitionMode = request.acquisition ?? 'auto';
  if (request.mode === 'crawl' && (acquisition === 'browser' || request.browser)) {
    return reject('CAPABILITY_UNAVAILABLE', job, { missingCapabilities: ['dynamic-rendering'], warnings: [{ code: 'BROWSER_CRAWL_NOT_AVAILABLE',
      message: 'Crawls read pages without a browser; extract one page to render JavaScript.' }] });
  }
  if (acquisition === 'static' && (browserOptionsRequested(request) || request.pagination?.strategy === 'infinite-scroll')) {
    return reject('INVALID_REQUEST', job, { warnings: [{ code: 'BROWSER_SETTINGS_NEED_BROWSER',
      message: 'Browser settings apply only in automatic or headless browser mode.' }] });
  }
  if (request.targets.length !== 1) {
    return reject('UNSUPPORTED_TARGET', job, { legacyCode: 'TARGET_UNSUPPORTED',
      warnings: [{ code: 'BULK_NOT_IMPLEMENTED', message: 'Requests with several targets are planned for Phase 04.' }] });
  }
  const { policy } = planning;
  if (policy.acceptedVersion !== policy.policyVersion) {
    return reject('POLICY_RESTRICTED', job, { legacyCode: 'TARGET_RESTRICTED',
      warnings: [{ code: 'POLICY_NOT_ACCEPTED', message: 'A workspace manager must accept the current scraper policy.' }] });
  }
  const target = request.targets[0]!;
  const classification = classifyTarget(target, { policy, ...(planning.contentType && { contentType: planning.contentType }) });
  if (classification.policy === 'restricted') return reject('POLICY_RESTRICTED', job, { classification, legacyCode: 'TARGET_RESTRICTED' });
  if (classification.policy === 'unsupported') return reject('UNSUPPORTED_TARGET', job, { classification, legacyCode: 'TARGET_UNSUPPORTED' });
  const needsConnector = classification.policy === 'connector-required';

  const required = requiredCapabilities(request, classification);
  const available = planning.registry.availableCapabilities();
  const missingCapabilities = required.filter((capability) => !available.has(capability));
  if (missingCapabilities.length) {
    return needsConnector
      ? reject('CONNECTOR_UNAVAILABLE', job, { classification, missingCapabilities, legacyCode: 'CONNECTOR_UNAVAILABLE' })
      : reject('CAPABILITY_UNAVAILABLE', job, { classification, missingCapabilities });
  }

  const { budget: resolved, warnings } = resolveBudget(planning.adminBudget, request.budget);
  const budget = request.pagination?.maxPages ? { ...resolved, maxPages: Math.min(resolved.maxPages, request.pagination.maxPages) } : resolved;
  if (classification.type === 'document' || classification.type === 'feed' || classification.type === 'api-endpoint') {
    warnings.push({ code: 'SEED_NOT_HTML', message: `The address looks like a ${classification.type}; the crawler records HTML pages only.` });
  }

  const excluded = new Set(request.enginePreferences?.excluded ?? []);
  const preferred = request.enginePreferences?.preferred ?? [];
  if (request.mode !== 'crawl' && !needsConnector) {
    const pipeline = await planPipeline(planning.registry, target, request.mode, { classification, policy }, required, excluded, preferred);
    if (pipeline) {
      // Automatic mode starts without a browser; a browser pipeline, if one is available and
      // not excluded, is planned now so escalation never picks an engine the plan did not name.
      let escalation: { engineId: string; engineVersion: string } | undefined;
      if (acquisition === 'auto' && !rendersInBrowser(request)) {
        const rendered = await planPipeline(planning.registry, target, request.mode, { classification, policy },
          required.map((capability) => capability === 'http-acquisition' ? 'dynamic-rendering' : capability), excluded, preferred);
        if (rendered && rendered.acquisition.definition.id !== pipeline.acquisition.definition.id) {
          escalation = { engineId: rendered.acquisition.definition.id, engineVersion: rendered.acquisition.definition.version };
        }
      }
      return {
        status: 'ready', request, target, mode: request.mode, classification, budget, warnings,
        engineId: pipeline.acquisition.definition.id, engineVersion: pipeline.acquisition.definition.version,
        requiredCapabilities: required, pipeline: { extractionEngines: pipeline.extractors },
        routing: { mode: acquisition, ...(escalation && { escalation }) },
        selectionReason: `${pipeline.acquisition.definition.id} acquires the page once; `
          + `${pipeline.extractors.map((engine) => engine.id).join(', ')} read it (${pipeline.reason})`
          + (escalation ? `; ${escalation.engineId} renders it if the static page needs a browser.` : '.'),
      };
    }
  }
  const eligible = (await planning.registry.eligible(target, request.mode, { classification, policy }, required))
    .filter(({ engine }) => !excluded.has(engine.definition.id))
    .filter(({ engine }) => !request.schema || !engine.definition.fields.length
      || request.schema.fields.every((field) => engine.definition.fields.includes(field.key)));
  if (!eligible.length) {
    return needsConnector
      ? reject('CONNECTOR_UNAVAILABLE', job, { classification, legacyCode: 'CONNECTOR_UNAVAILABLE', warnings })
      : reject('ENGINE_UNAVAILABLE', job, { classification, legacyCode: 'ENGINE_UNAVAILABLE', warnings });
  }
  const chosen = eligible.find(({ engine }) => preferred.includes(engine.definition.id)) ?? eligible[0]!;
  const why = preferred.includes(chosen.engine.definition.id) ? 'requested and eligible' : 'the first registered eligible engine';
  return {
    status: 'ready', request, target, mode: request.mode, classification, budget, warnings,
    engineId: chosen.engine.definition.id, engineVersion: chosen.engine.definition.version, requiredCapabilities: required,
    selectionReason: `${chosen.engine.definition.id} is ${why}; it provides ${required.join(', ')} `
      + `for ${classification.type} targets in ${request.mode} mode (${chosen.support.reason}).`,
  };
}

/** True for deadline aborts (AbortSignal.timeout or our own expiry), as opposed to cancellation. */
export function isTimeout(reason: unknown): boolean {
  return typeof reason === 'object' && reason !== null && (reason as { name?: unknown }).name === 'TimeoutError';
}

export function emptyResult(engineId: string, engineVersion: string, outcome: EngineExecutionResult['outcome'], error: ScraperError,
  correlationId: string): EngineExecutionResult {
  return { engineId, engineVersion, outcome, records: [], evidence: [], warnings: [], errors: [error.toJSON(correlationId)],
    usage: { requests: 0, bytes: 0, pages: 0, redirects: 0, durationMs: 0 } };
}

/**
 * Executes a ready plan with its budget deadline and the caller's signal, and
 * validates what the engine returns. Restricted outcomes are final.
 */
export async function executePlan(plan: ReadyPlan, registry: EngineRegistry, job: JobContext, policy: AccessPolicy,
  signal: AbortSignal): Promise<ExtractionResult> {
  if (plan.pipeline) return executePipeline(plan, registry, job, policy, signal);
  const started = Date.now();
  const deadline = started + plan.budget.maxDurationMs;
  // A referenced timer (unlike AbortSignal.timeout) keeps the deadline firing even when the
  // engine waits on nothing else; it is cleared as soon as the engine returns.
  const expiry = new AbortController();
  const timer = setTimeout(() => expiry.abort(new DOMException('The execution deadline passed.', 'TimeoutError')), plan.budget.maxDurationMs);
  const engineSignal = AbortSignal.any([signal, expiry.signal]);
  const candidate = registry.isUsable(plan.engineId) ? registry.get(plan.engineId) : undefined;
  const engine = candidate && isCompleteEngine(candidate) ? candidate : undefined;
  let result: EngineExecutionResult;
  if (!engine) {
    result = emptyResult(plan.engineId, plan.engineVersion, 'failed', new ScraperError('ENGINE_UNAVAILABLE', 'ENGINE_UNAVAILABLE'), job.correlationId);
  } else {
    const context: EngineContext = { job, policy, budget: plan.budget, classification: plan.classification, signal: engineSignal, deadline };
    try {
      // Returns at the deadline or on cancellation even if the engine ignores its signal.
      const stopped = new Promise<never>((_resolve, reject) => {
        if (engineSignal.aborted) reject(engineSignal.reason);
        engineSignal.addEventListener('abort', () => reject(engineSignal.reason), { once: true });
      });
      result = engineExecutionResultSchema.parse(await Promise.race([engine.execute(plan.request, context), stopped]));
      const problems = evidenceIntegrityProblems(result.records, result.evidence);
      if (problems.length) throw new Error(`Engine returned inconsistent evidence: ${problems[0]}`);
    } catch {
      const cancelled = signal.aborted && !isTimeout(signal.reason);
      const error = cancelled ? new ScraperError('CANCELLED', 'CRAWL_CANCELLED')
        : engineSignal.aborted ? new ScraperError('REQUEST_TIMEOUT', 'CRAWL_TIMEOUT') : new ScraperError('INTERNAL_ERROR', 'CRAWL_FAILED');
      result = emptyResult(plan.engineId, plan.engineVersion, cancelled ? 'cancelled' : 'failed', error, job.correlationId);
    }
  }
  clearTimeout(timer);
  // Revoke the engine's capabilities: whatever the engine still holds (network calls made
  // through executionScoped or its context signal) stops now, so an engine that ignored its
  // signal cannot keep fetching or deliver a result after this function has returned.
  expiry.abort(new DOMException('The execution has finished.', 'AbortError'));
  const [firstError] = result.errors;
  const diagnostics: ExecutionDiagnostics = {
    correlationId: job.correlationId, jobId: job.jobId,
    ...('url' in plan.target && { target: redactUrl(plan.target.url) }),
    classification: plan.classification.type, policyDecision: plan.classification.policy,
    engineId: plan.engineId, selectionReason: plan.selectionReason.slice(0, 300), outcome: result.outcome,
    ...(firstError && { errorCode: firstError.legacyCode ?? firstError.code, retryable: firstError.retryable }),
    durationMs: Date.now() - started, usage: result.usage,
  };
  return { contractVersion: SCRAPER_CONTRACT_VERSION, jobId: job.jobId, outcome: result.outcome, records: result.records,
    evidence: result.evidence, warnings: [...plan.warnings, ...result.warnings], errors: result.errors, diagnostics };
}

/** Diagnostics for a plan that never reached an engine. */
export function rejectedDiagnostics(plan: RejectedPlan, job: JobContext, target?: string): ExecutionDiagnostics {
  return {
    correlationId: job.correlationId, jobId: job.jobId, ...(target && { target: redactUrl(target) }),
    ...(plan.classification && { classification: plan.classification.type, policyDecision: plan.classification.policy }),
    outcome: plan.outcome, errorCode: plan.error.legacyCode ?? plan.error.code, retryable: plan.error.retryable, durationMs: 0,
  };
}
