import type {
  EngineContext, EngineDefinition, EngineHealthResult, EngineSupportResult, ExtractionEngine, ExtractionOutput, ExtractionRequest,
  ExtractionSection, PageArtifact,
} from '@docconv/scraper-core';
import { RecordBuilder } from './builder';
import { loadDocument } from './dom';
import { extractArticle, removeRestrictedSections } from './html/article';
import type { HtmlContext } from './html/context';
import { DiscoveryList, discoverHtmlFields } from './html/discovery';
import { extractCustomFields } from './html/fields';
import { extractMetadata } from './html/metadata';
import { extractHtmlProduct } from './html/product';
import { renderingSignals } from './html/signals';
import { extractForms, extractHeadings, extractImages, extractLinks, extractTables } from './html/structure';
import { LimitExceededError, resolveLimits, type ExtractionLimits } from './limits';

export const HTML_ENGINE_ID = 'html-dom';
export const HTML_ENGINE_VERSION = '1.0.0';

/** Sections an extract request gets when it names none. */
export function sectionsFor(request: ExtractionRequest): Set<ExtractionSection> {
  return new Set(request.include ?? ['metadata', 'structured-data', 'article', 'tables', 'links', 'images', 'headings', 'forms']);
}

/** Discovery runs when asked, and by default for previews. */
export function discoveryRequested(request: ExtractionRequest): boolean {
  return request.discover ?? request.mode === 'preview';
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * E05: reads an acquired HTML artifact with CSS selectors and the parse tree.
 * Never fetches, never runs scripts, never submits forms.
 */
export class HtmlDomEngine implements ExtractionEngine {
  readonly definition: EngineDefinition = {
    id: HTML_ENGINE_ID, version: HTML_ENGINE_VERSION, stage: 'extraction', contentKinds: ['html'],
    description: 'Static HTML extraction: custom CSS fields, records, metadata, main content, tables, links, images, headings, forms and field discovery.',
    capabilities: ['static-html-extraction', 'source-evidence'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [],
  };

  private readonly limits: ExtractionLimits;

  constructor(options: { limits?: Partial<ExtractionLimits> } = {}) {
    this.limits = resolveLimits(options.limits);
  }

  available(): boolean {
    return true;
  }

  accepts(artifact: PageArtifact): EngineSupportResult {
    return artifact.contentKind === 'html'
      ? { supported: true, reason: 'HTML document' }
      : { supported: false, reason: `${artifact.contentKind} content is not HTML` };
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
      if (error instanceof LimitExceededError) {
        return { records: [], evidence: [], warnings: [{ code: 'RESOURCE_LIMIT_EXCEEDED', message: error.message }], incomplete: true, signals: [] };
      }
      throw error;
    }
    const builder = new RecordBuilder({ id: HTML_ENGINE_ID, version: HTML_ENGINE_VERSION }, artifact);
    const html: HtmlContext = {
      $: loaded.$, artifact, request, baseUrl: loaded.baseUrl, pageHost: new URL(artifact.finalUrl).hostname,
      limits: this.limits, builder, warnings,
    };
    removeRestrictedSections(html);
    const sections = sectionsFor(request);
    // Signals describe the page as served, before any section runs.
    const signals = renderingSignals(html);
    const steps: Array<[boolean, () => void]> = [
      [true, () => extractCustomFields(html)],
      [sections.has('metadata'), () => extractMetadata(html)],
      [sections.has('structured-data'), () => extractHtmlProduct(html)],
      [sections.has('article'), () => extractArticle(html)],
      [sections.has('tables'), () => extractTables(html)],
      [sections.has('headings'), () => extractHeadings(html)],
      [sections.has('links'), () => extractLinks(html)],
      [sections.has('images'), () => extractImages(html)],
      [sections.has('forms'), () => extractForms(html)],
    ];
    for (const [enabled, step] of steps) {
      if (!enabled) continue;
      if (context.signal.aborted) throw context.signal.reason;
      step();
      // Lets cancellation and the deadline take effect between sections.
      await yieldToEventLoop();
    }
    const discovered = new DiscoveryList(this.limits.maxDiscoveredFields);
    if (discoveryRequested(request)) discoverHtmlFields(html, discovered);
    const { records, evidence } = builder.result();
    return { records, evidence, warnings, discoveredFields: discovered.fields, signals };
  }
}
