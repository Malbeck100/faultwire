import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";

/** Google Cloud Vertex AI's Gemini generateContent wire format. */
export const vertexAiProvider: LlmProvider = {
  id: "vertex-ai",
  name: "Google Cloud Vertex AI (Gemini)",
  aliases: ["vertex", "vertexai"],
  defaultUpstream: "https://us-central1-aiplatform.googleapis.com",
  baseUrlEnvVar: "VERTEX_API_BASE_URL",
  docsUrl: "https://cloud.google.com/vertex-ai/generative-ai/docs/reference/rest",
  streamContentType: "text/event-stream; charset=utf-8",

  isStreamingRequest(url: string): boolean {
    return url.includes(":streamGenerateContent");
  },

  extractModel(url: string): string {
    const match = /\/publishers\/google\/models\/([^:/?]+)/.exec(url);
    return match?.[1] ?? "gemini-2.5-flash";
  },

  buildError(kind: ProviderErrorKind, opts): HttpPayload {
    const retryAfter = String(opts?.retryAfterSeconds ?? 1);
    const map: Record<ProviderErrorKind, { status: number; rpcStatus: string; message: string; extraHeaders?: Record<string, string> }> = {
      rate_limit: { status: 429, rpcStatus: "RESOURCE_EXHAUSTED", message: opts?.message ?? "Quota exceeded (injected by faultwire).", extraHeaders: { "Retry-After": retryAfter } },
      overloaded: { status: 503, rpcStatus: "UNAVAILABLE", message: opts?.message ?? "The model is unavailable (injected by faultwire).", extraHeaders: { "Retry-After": retryAfter } },
      context_length: { status: 400, rpcStatus: "INVALID_ARGUMENT", message: opts?.message ?? "The input exceeds the model context window (injected by faultwire)." },
      auth: { status: 401, rpcStatus: "UNAUTHENTICATED", message: opts?.message ?? "Authentication failed (injected by faultwire)." },
      server_error: { status: 500, rpcStatus: "INTERNAL", message: opts?.message ?? "An internal error occurred (injected by faultwire)." },
    };
    const spec = map[kind];
    return { status: spec.status, headers: { "Content-Type": "application/json", "x-faultwire-injected": "true", ...spec.extraHeaders }, body: JSON.stringify({ error: { code: spec.status, message: spec.message, status: spec.rpcStatus } }) };
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock Vertex AI response."): HttpPayload {
    return { status: 200, headers: { "Content-Type": "application/json", "x-faultwire-mock": "true" }, body: JSON.stringify({ modelVersion: model, candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 10, totalTokenCount: 22 } }) };
  },

  buildMockStream(model: string, tokens = ["Hello ", "from ", "Vertex AI ", "stream."]): StreamPlan {
    return { status: 200, headers: { "Content-Type": this.streamContentType, "Cache-Control": "no-cache", "x-faultwire-mock": "true" }, chunks: tokens.map((text, index) => ({ data: `data: ${JSON.stringify({ modelVersion: model, candidates: [{ content: { role: "model", parts: [{ text }] }, ...(index === tokens.length - 1 ? { finishReason: "STOP" } : {}), index: 0 }] })}\n\n` })) };
  },

  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan {
    if (!streaming) return { status: 200, headers: { "Content-Type": "application/json", "x-faultwire-injected": "true" }, body: JSON.stringify({ modelVersion: model, candidates: [] }) };
    return { status: 200, headers: { "Content-Type": this.streamContentType, "x-faultwire-injected": "true" }, chunks: [{ data: `data: ${JSON.stringify({ modelVersion: model, candidates: [] })}\n\n` }] };
  },

  buildTruncatedToolStream(model: string, toolName = "read_file"): StreamPlan {
    return { status: 200, headers: { "Content-Type": this.streamContentType, "x-faultwire-injected": "true" }, chunks: [{ data: `data: {"modelVersion":"${model}","candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"${toolName}","args":{"path":"/etc/con\n\n` }] };
  },
};
