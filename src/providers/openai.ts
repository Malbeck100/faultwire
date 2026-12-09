import crypto from "node:crypto";
import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";

function reqId(): string {
  return `req_fw_${crypto.randomBytes(8).toString("hex")}`;
}

function chatId(): string {
  return `chatcmpl-fw-${crypto.randomBytes(8).toString("hex")}`;
}

function parseJsonSafe(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export const openaiProvider: LlmProvider = {
  id: "openai",
  name: "OpenAI (Chat Completions)",
  aliases: ["gpt", "openai-chat"],
  defaultUpstream: "https://api.openai.com",
  baseUrlEnvVar: "OPENAI_BASE_URL",
  docsUrl: "https://platform.openai.com/docs/guides/error-codes",
  streamContentType: "text/event-stream; charset=utf-8",

  isStreamingRequest(_url: string, bodyText: string): boolean {
    return parseJsonSafe(bodyText)?.["stream"] === true;
  },

  extractModel(_url: string, bodyText: string): string {
    const model = parseJsonSafe(bodyText)?.["model"];
    return typeof model === "string" && model.length > 0 ? model : "gpt-4o-mini";
  },

  buildError(kind: ProviderErrorKind, opts): HttpPayload {
    const retryAfter = String(opts?.retryAfterSeconds ?? 1);
    const map: Record<
      ProviderErrorKind,
      {
        status: number;
        type: string;
        code: string;
        message: string;
        extraHeaders?: Record<string, string>;
      }
    > = {
      rate_limit: {
        status: 429,
        type: "requests",
        code: "rate_limit_exceeded",
        message:
          opts?.message ??
          "Rate limit reached for requests per min (RPM) (injected by faultwire).",
        extraHeaders: { "Retry-After": retryAfter },
      },
      overloaded: {
        status: 503,
        type: "server_error",
        code: "engine_overloaded",
        message:
          opts?.message ??
          "The engine is currently overloaded, please try again later (injected by faultwire).",
        extraHeaders: { "Retry-After": retryAfter },
      },
      context_length: {
        status: 400,
        type: "invalid_request_error",
        code: "context_length_exceeded",
        message:
          opts?.message ??
          "This model's maximum context length is 128000 tokens (injected by faultwire).",
      },
      auth: {
        status: 401,
        type: "invalid_request_error",
        code: "invalid_api_key",
        message: opts?.message ?? "Incorrect API key provided (injected by faultwire).",
      },
      server_error: {
        status: 500,
        type: "server_error",
        code: "server_error",
        message:
          opts?.message ??
          "The server had an error while processing your request (injected by faultwire).",
      },
    };

    const spec = map[kind];
    return {
      status: spec.status,
      headers: {
        "Content-Type": "application/json",
        "x-request-id": reqId(),
        "x-faultwire-injected": "true",
        ...spec.extraHeaders,
      },
      body: JSON.stringify({
        error: {
          message: spec.message,
          type: spec.type,
          param: null,
          code: spec.code,
        },
      }),
    };
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock OpenAI response."): HttpPayload {
    return {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-request-id": reqId(),
        "x-faultwire-mock": "true",
      },
      body: JSON.stringify({
        id: chatId(),
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: text },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 14, completion_tokens: 10, total_tokens: 24 },
      }),
    };
  },

  buildMockStream(model: string, tokens = ["Hello ", "from ", "faultwire ", "stream."]): StreamPlan {
    const id = chatId();
    const created = Math.floor(Date.now() / 1000);
    const chunks = [
      ...tokens.map((t, idx) => ({
        data: `data: ${JSON.stringify({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [
            {
              index: 0,
              delta: idx === 0 ? { role: "assistant", content: t } : { content: t },
              finish_reason: null,
            },
          ],
        })}\n\n`,
      })),
      {
        data: `data: ${JSON.stringify({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        })}\n\n`,
      },
      { data: "data: [DONE]\n\n" },
    ];

    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "x-request-id": reqId(),
        "x-faultwire-mock": "true",
      },
      chunks,
    };
  },

  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan {
    const id = chatId();
    const created = Math.floor(Date.now() / 1000);
    if (!streaming) {
      return {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-request-id": reqId(),
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify({
          id,
          object: "chat.completion",
          created,
          model,
          choices: [],
          usage: { prompt_tokens: 14, completion_tokens: 0, total_tokens: 14 },
        }),
      };
    }

    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "x-request-id": reqId(),
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          })}\n\n`,
        },
        { data: "data: [DONE]\n\n" },
      ],
    };
  },

  buildTruncatedToolStream(model: string, toolName = "read_file"): StreamPlan {
    const id = chatId();
    const created = Math.floor(Date.now() / 1000);
    const callId = `call_fw_${crypto.randomBytes(6).toString("hex")}`;
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "x-request-id": reqId(),
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      index: 0,
                      id: callId,
                      type: "function",
                      function: { name: toolName, arguments: '{"path": "/etc/con' },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
        },
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "length" }],
          })}\n\n`,
        },
        { data: "data: [DONE]\n\n" },
      ],
    };
  },
};
