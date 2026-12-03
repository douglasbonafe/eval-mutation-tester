import { describe, expect, it } from "vitest";
import { OpenAICompatibleModel, openAICompatibleFromEnv } from "../src/models/openai-compatible.js";

interface Captured {
  url: string;
  init: RequestInit;
}

function fakeFetch(status: number, body: unknown, captured: Captured[]): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}

describe("OpenAICompatibleModel", () => {
  it("posts the prompt as a single user message at temperature 0 and returns the content", async () => {
    const captured: Captured[] = [];
    const model = new OpenAICompatibleModel({
      baseUrl: "http://llm.local/v1/",
      model: "m-1",
      apiKey: "k",
      fetchImpl: fakeFetch(200, { choices: [{ message: { content: '{"category":"billing"}' } }] }, captured),
    });
    expect(await model.complete("PROMPT")).toBe('{"category":"billing"}');
    expect(captured).toHaveLength(1);
    expect(captured[0]!.url).toBe("http://llm.local/v1/chat/completions");
    expect(captured[0]!.init.method).toBe("POST");
    expect((captured[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(JSON.parse(String(captured[0]!.init.body))).toEqual({
      model: "m-1",
      temperature: 0,
      messages: [{ role: "user", content: "PROMPT" }],
    });
    expect(model.name).toBe("openai-compatible:m-1");
  });

  it("omits the authorization header without an API key", async () => {
    const captured: Captured[] = [];
    const model = new OpenAICompatibleModel({ baseUrl: "http://x", model: "m", fetchImpl: fakeFetch(200, { choices: [{ message: { content: "ok" } }] }, captured) });
    await model.complete("p");
    expect(captured[0]!.init.headers).not.toHaveProperty("authorization");
  });

  it("surfaces HTTP errors and malformed responses", async () => {
    const failing = new OpenAICompatibleModel({ baseUrl: "http://x", model: "m", fetchImpl: fakeFetch(429, "rate limited", []) });
    await expect(failing.complete("p")).rejects.toThrow("LLM request failed with HTTP 429: rate limited");
    const empty = new OpenAICompatibleModel({ baseUrl: "http://x", model: "m", fetchImpl: fakeFetch(200, { choices: [] }, []) });
    await expect(empty.complete("p")).rejects.toThrow(/no choices\[0\]\.message\.content/);
  });
});

describe("openAICompatibleFromEnv", () => {
  it("requires base URL and model", () => {
    expect(() => openAICompatibleFromEnv({ EMT_LLM_MODEL: "m" })).toThrow(/EMT_LLM_BASE_URL/);
    expect(openAICompatibleFromEnv({ EMT_LLM_BASE_URL: "http://x", EMT_LLM_MODEL: "m" }).name).toBe("openai-compatible:m");
  });
});
