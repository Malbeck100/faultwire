import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";
import { openaiProvider } from "./openai.js";

// Illustrative quotas. Exhaust the token budget while daily requests remain.
function withLimits<T extends HttpPayload | StreamPlan>(reply: T, wait?: number): T {
  const headers = reply.headers;
  headers["x-ratelimit-limit-requests"] = "1000";
  headers["x-ratelimit-remaining-requests"] = "990";
  headers["x-ratelimit-reset-requests"] = "14m24s";
  headers["x-ratelimit-limit-tokens"] = "6000";
  headers["x-ratelimit-remaining-tokens"] = wait === undefined ? "5900" : "0";
  headers["x-ratelimit-reset-tokens"] = String(wait ?? 1) + "s";
  if (wait !== undefined) headers["retry-after"] = String(wait);
  return reply;
}

export const groqProvider = {
  ...openaiProvider,
  id: "groq",
  name: "Groq (Chat Completions)",
  aliases: [],
  defaultUpstream: "https://api.groq.com",
  baseUrlEnvVar: "GROQ_BASE_URL",
  docsUrl: "https://console.groq.com/docs/errors",

  extractModel(_url: string, bodyText: string): string {
    try {
      const model = JSON.parse(bodyText)?.model;
      if (typeof model === "string" && model.length > 0) return model;
    } catch {
      // The proxy must also be able to inject faults into malformed requests.
    }
    return "llama-3.3-70b-versatile";
  },

  buildError(
    kind: ProviderErrorKind | "tool_use_failed",
    opts?: { retryAfterSeconds?: number; message?: string },
  ): HttpPayload {
    const reply = openaiProvider.buildError(kind === "tool_use_failed" ? "context_length" : kind, opts);
    // Groq only returns retry-after on 429, including when simulating overload.
    delete reply.headers["Retry-After"];
    const { error } = JSON.parse(reply.body);
    delete error.param;
    if (kind === "tool_use_failed") {
      error.message = opts?.message ?? "Failed to generate a function call (injected by faultwire).";
      error.code = "tool_use_failed";
      error.failed_generation = '<function=example>{"item":}</function>';
    } else if (kind === "rate_limit") {
      error.message = opts?.message ?? "Rate limit reached on tokens per minute (injected by faultwire).";
      error.type = "tokens";
    }
    reply.body = JSON.stringify({ error });
    return withLimits(reply, kind === "rate_limit" ? opts?.retryAfterSeconds ?? 1 : undefined);
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock Groq response.") {
    return withLimits(openaiProvider.buildMockSuccess(model, text));
  },
  buildMockStream(model: string, tokens?: string[]) {
    return withLimits(openaiProvider.buildMockStream(model, tokens));
  },
  buildEmptyResponse(model: string, streaming: boolean) {
    return withLimits(openaiProvider.buildEmptyResponse(model, streaming));
  },
  buildTruncatedToolStream(model: string, toolName?: string) {
    return withLimits(openaiProvider.buildTruncatedToolStream(model, toolName));
  },
} satisfies LlmProvider;
