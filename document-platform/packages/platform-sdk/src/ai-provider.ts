export interface AiPromptMessage {
  role: 'system' | 'developer' | 'user' | 'assistant';
  content: string;
}

export interface StructuredGenerationOptions {
  schemaName: string;
  schema: Record<string, unknown>;
}

export abstract class AiProvider {
  abstract readonly providerName: string;
  abstract readonly chatModel: string;
  abstract readonly embeddingModel: string;
  abstract isConfigured(): boolean;
  async reserveImage(_orgId: string, _body: unknown): Promise<void> {}
  abstract generate(messages: AiPromptMessage[], signal?: AbortSignal): Promise<string>;
  abstract generateStructured<T>(
    messages: AiPromptMessage[],
    options: StructuredGenerationOptions,
    signal?: AbortSignal,
  ): Promise<T>;
  abstract embedText(text: string): Promise<number[] | null>;
  abstract embedBatch(texts: string[]): Promise<Array<number[] | null>>;

  async generateStructuredMeasured<T>(
    messages: AiPromptMessage[],
    options: StructuredGenerationOptions,
    signal?: AbortSignal,
  ): Promise<{ value: T; inputTokens: number; outputTokens: number; model: string }> {
    const value = await this.generateStructured<T>(messages, options, signal);
    return {
      value,
      inputTokens: estimateTokens(JSON.stringify(messages)),
      outputTokens: estimateTokens(JSON.stringify(value)),
      model: this.chatModel,
    };
  }
}

export function estimateTokens(value: string): number {
  return Math.max(1, Math.ceil(value.length / 4));
}
