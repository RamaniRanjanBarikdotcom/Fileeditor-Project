import type {
  EngineContext, EngineDefinition, EngineHealthResult, EngineSupportResult, ExtractionEngine, ExtractionOutput, ExtractionRequest, PageArtifact,
} from '@docconv/scraper-core';
import { RecordBuilder } from './builder';
import { loadDocument } from './dom';
import { removeRestrictedSections } from './html/article';
import { DiscoveryList } from './html/discovery';
import { discoveryRequested, sectionsFor } from './html-engine';
import { LimitExceededError, resolveLimits, type ExtractionLimits } from './limits';
import { discoverJsonPaths, extractJsonPathFields, jsonRoots, readEmbeddedJson, summarizeEmbedded } from './structured/embedded';
import { EntityMapper } from './structured/entities';
import { NodeIndex, type SdNode } from './structured/nodes';
import { readJsonLd, readMicrodata, readRdfa, type ReadIssue } from './structured/readers';
import { extractSocialMetadata } from './structured/social';

export const STRUCTURED_ENGINE_ID = 'structured-data';
export const STRUCTURED_ENGINE_VERSION = '1.0.0';

/**
 * E06: JSON-LD, microdata, RDFa, Open Graph, Twitter Cards and embedded JSON
 * from an acquired HTML artifact. Remote @context documents are never fetched,
 * no script is evaluated, and publisher claims stay unverified observations.
 */
export class StructuredDataEngine implements ExtractionEngine {
  readonly definition: EngineDefinition = {
    id: STRUCTURED_ENGINE_ID, version: STRUCTURED_ENGINE_VERSION, stage: 'extraction', contentKinds: ['html'],
    description: 'Structured data: JSON-LD (with @graph and @id references), microdata, RDFa, Open Graph, Twitter Cards and embedded JSON; schema.org entity records and JSON-path fields.',
    capabilities: ['structured-data-extraction', 'source-evidence'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [],
  };

  private readonly limits: ExtractionLimits;

  constructor(options: { limits?: Partial<ExtractionLimits> } = {}) {
    this.limits = resolveLimits(options.limits);
  }

  available(): boolean {
    return true;
  }

  accepts(artifact: PageArtifact, request: ExtractionRequest): EngineSupportResult {
    if (artifact.contentKind !== 'html') return { supported: false, reason: `${artifact.contentKind} content is not HTML` };
    const wanted = sectionsFor(request).has('structured-data') || (request.schema?.fields ?? []).some((field) => field.source?.kind === 'json-path');
    return wanted ? { supported: true, reason: 'HTML document' } : { supported: false, reason: 'structured data was not requested' };
  }

  async healthCheck(): Promise<EngineHealthResult> {
    return { status: 'healthy', checkedAt: new Date().toISOString() };
  }

  async extract(artifact: PageArtifact, request: ExtractionRequest, context: EngineContext): Promise<ExtractionOutput> {
    const warnings: ExtractionOutput['warnings'] = [];
    let loaded;
    try {
      loaded = loadDocument(artifact.content, artifact.finalUrl, this.limits);
    } catch (error) {
      if (error instanceof LimitExceededError) return { records: [], evidence: [], warnings: [{ code: 'RESOURCE_LIMIT_EXCEEDED', message: error.message }], incomplete: true };
      throw error;
    }
    const { $, baseUrl } = loaded;
    // The same publisher restrictions as the HTML engine: marked sections are never read.
    removeRestrictedSections({ $, limits: this.limits, warnings });
    const builder = new RecordBuilder({ id: STRUCTURED_ENGINE_ID, version: STRUCTURED_ENGINE_VERSION }, artifact);
    const issues: ReadIssue[] = [];
    const jsonLd = readJsonLd($, this.limits, issues);
    const embedded = readEmbeddedJson($, this.limits, warnings);
    const roots = jsonRoots(jsonLd, embedded);
    extractJsonPathFields(request, roots, builder, baseUrl, this.limits, warnings);
    if (context.signal.aborted) throw context.signal.reason;
    if (sectionsFor(request).has('structured-data')) {
      const index = new NodeIndex();
      const topLevel: SdNode[] = [];
      for (const block of jsonLd) for (const root of block.roots) if (typeof root === 'object' && root.kind === 'node') topLevel.push(root);
      topLevel.push(...readMicrodata($, baseUrl, this.limits), ...readRdfa($, baseUrl, this.limits));
      const all = index.collect(topLevel);
      const mapper = new EntityMapper({ builder, index, base: baseUrl, warnings, maxEntities: this.limits.maxEntities });
      mapper.planChildren(all);
      mapper.emitTopLevel(topLevel);
      if (mapper.ignoredTypes.size) {
        const listed = [...mapper.ignoredTypes].slice(0, 8).map(([type, count]) => `${type} (${count})`).join(', ');
        warnings.push({ code: 'STRUCTURED_TYPES_NOT_MAPPED', message: `Types without a dedicated record: ${listed}.` });
      }
      extractSocialMetadata($, builder, baseUrl);
      summarizeEmbedded(embedded, builder);
      if (topLevel.length) warnings.push({ code: 'PUBLISHER_CLAIMS', message: 'Structured data is what the publisher states; it has not been independently verified.' });
    }
    warnings.push(...issues.map((issue) => ({ code: issue.code, message: issue.message.slice(0, 300) })));
    const discovered = new DiscoveryList(this.limits.maxDiscoveredFields);
    if (discoveryRequested(request)) discoverJsonPaths(roots, (field) => discovered.add(field));
    const { records, evidence } = builder.result();
    return { records, evidence, warnings: warnings.slice(0, 100), discoveredFields: discovered.fields };
  }
}
