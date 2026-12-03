import type { Model } from "./model.js";

export interface OpenAICompatibleOptions {
  /** e.g. https://api.openai.com/v1 or http://localhost:11434/v1 (Ollama). */
  baseUrl: string;
  model: string;
  apiKey?: string;
  temperature?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Minimal adapter for any server exposing the OpenAI-style
 * `POST {baseUrl}/chat/completions` endpoint. Optional: CI never uses it.
 */
export class OpenAICompatibleModel implements Model {
  readonly name: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.name = `openai-compatible:${options.model}`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(prompt: string): Promise<string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.options.apiKey) headers.authorization = `Bearer ${this.options.apiKey}`;
    const response = await this.fetchImpl(`${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.options.model,
        temperature: this.options.temperature ?? 0,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`LLM request failed with HTTP ${response.status}: ${body.slice(0, 300)}`);
    }
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("LLM response has no choices[0].message.content string");
    return content;
  }
}

/** Build the adapter from EMT_LLM_BASE_URL / EMT_LLM_MODEL / EMT_LLM_API_KEY. */
export function openAICompatibleFromEnv(env: NodeJS.ProcessEnv = process.env): OpenAICompatibleModel {
  const baseUrl = env.EMT_LLM_BASE_URL;
  const model = env.EMT_LLM_MODEL;
  if (!baseUrl || !model) {
    throw new Error("--model openai-compatible needs EMT_LLM_BASE_URL and EMT_LLM_MODEL (EMT_LLM_API_KEY is optional)");
  }
  return new OpenAICompatibleModel({ baseUrl, model, apiKey: env.EMT_LLM_API_KEY });
}
