import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";

export const geminiProvider: LlmProvider = {
  id: "gemini",
  name: "Google Gemini (GenerateContent API)",
  aliases: ["google"],
  defaultUpstream: "https://generativelanguage.googleapis.com",
  baseUrlEnvVar: "GEMINI_API_BASE_URL",
  docsUrl: "https://ai.google.dev/gemini-api/docs/troubleshooting",
  streamContentType: "text/event-stream; charset=utf-8",

  isStreamingRequest(url: string): boolean {
    return url.includes("streamGenerateContent") || url.includes("alt=sse");
  },

  extractModel(url: string): string {
    const match = /\/models\/([^:/?]+)/.exec(url);
    return match?.[1] ?? "gemini-2.5-flash";
  },

  buildError(kind: ProviderErrorKind, opts): HttpPayload {
    const retryAfter = String(opts?.retryAfterSeconds ?? 1);
    const map: Record<
      ProviderErrorKind,
      { status: number; rpcStatus: string; message: string; extraHeaders?: Record<string, string> }
    > = {
      rate_limit: {
        status: 429,
        rpcStatus: "RESOURCE_EXHAUSTED",
        message: opts?.message ?? "Quota exceeded for quota metric (injected by faultwire).",
        extraHeaders: { "Retry-After": retryAfter },
      },
      overloaded: {
        status: 503,
        rpcStatus: "UNAVAILABLE",
        message: opts?.message ?? "The model is overloaded. Please try again later (injected by faultwire).",
        extraHeaders: { "Retry-After": retryAfter },
      },
      context_length: {
        status: 400,
        rpcStatus: "INVALID_ARGUMENT",
        message: opts?.message ?? "The input token count exceeds the maximum number of tokens allowed (injected by faultwire).",
      },
      auth: {
        status: 401,
        rpcStatus: "UNAUTHENTICATED",
        message: opts?.message ?? "API key not valid (injected by faultwire).",
      },
      server_error: {
        status: 500,
        rpcStatus: "INTERNAL",
        message: opts?.message ?? "An internal error has occurred (injected by faultwire).",
      },
    };

    const spec = map[kind];
    return {
      status: spec.status,
      headers: {
        "Content-Type": "application/json",
        "x-faultwire-injected": "true",
        ...spec.extraHeaders,
      },
      body: JSON.stringify({
        error: {
          code: spec.status,
          message: spec.message,
          status: spec.rpcStatus,
        },
      }),
    };
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock Gemini response."): HttpPayload {
    return {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-faultwire-mock": "true",
      },
      body: JSON.stringify({
        modelVersion: model,
        candidates: [
          {
            content: { role: "model", parts: [{ text }] },
            finishReason: "STOP",
            index: 0,
          },
        ],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 10, totalTokenCount: 22 },
      }),
    };
  },

  buildMockStream(model: string, tokens = ["Hello ", "from ", "faultwire ", "stream."]): StreamPlan {
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "x-faultwire-mock": "true",
      },
      chunks: tokens.map((t, idx) => ({
        data: `data: ${JSON.stringify({
          modelVersion: model,
          candidates: [
            {
              content: { role: "model", parts: [{ text: t }] },
              ...(idx === tokens.length - 1 ? { finishReason: "STOP" } : {}),
              index: 0,
            },
          ],
        })}\n\n`,
      })),
    };
  },

  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan {
    if (!streaming) {
      return {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify({
          modelVersion: model,
          candidates: [],
        }),
      };
    }

    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "x-faultwire-injected": "true",
      },
      chunks: [{ data: `data: ${JSON.stringify({ modelVersion: model, candidates: [] })}\n\n` }],
    };
  },

  buildTruncatedToolStream(model: string, toolName = "read_file"): StreamPlan {
    // Emit a truncated SSE JSON payload mid-functionCall to exercise malformed stream parsing.
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: `data: {"modelVersion":"${model}","candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"${toolName}","args":{"path":"/etc/con\n\n`,
        },
      ],
    };
  },
};
