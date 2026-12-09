import crypto from "node:crypto";
import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";

function reqId(): string {
  return `req_fw_${crypto.randomBytes(8).toString("hex")}`;
}

function msgId(): string {
  return `msg_fw_${crypto.randomBytes(8).toString("hex")}`;
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function parseJsonSafe(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export const anthropicProvider: LlmProvider = {
  id: "anthropic",
  name: "Anthropic (Messages API)",
  aliases: ["claude"],
  defaultUpstream: "https://api.anthropic.com",
  baseUrlEnvVar: "ANTHROPIC_BASE_URL",
  docsUrl: "https://docs.anthropic.com/en/api/errors",
  streamContentType: "text/event-stream; charset=utf-8",

  isStreamingRequest(_url: string, bodyText: string): boolean {
    return parseJsonSafe(bodyText)?.["stream"] === true;
  },

  extractModel(_url: string, bodyText: string): string {
    const model = parseJsonSafe(bodyText)?.["model"];
    return typeof model === "string" && model.length > 0 ? model : "claude-sonnet-4-5";
  },

  buildError(kind: ProviderErrorKind, opts): HttpPayload {
    const requestId = reqId();
    const retryAfter = String(opts?.retryAfterSeconds ?? 1);

    const map: Record<
      ProviderErrorKind,
      { status: number; type: string; message: string; extraHeaders?: Record<string, string> }
    > = {
      rate_limit: {
        status: 429,
        type: "rate_limit_error",
        message:
          opts?.message ??
          "This request would exceed your organization's rate limit (injected by faultwire).",
        extraHeaders: { "Retry-After": retryAfter },
      },
      overloaded: {
        status: 529,
        type: "overloaded_error",
        message: opts?.message ?? "Overloaded (injected by faultwire).",
        extraHeaders: { "Retry-After": retryAfter },
      },
      context_length: {
        status: 400,
        type: "invalid_request_error",
        message:
          opts?.message ??
          "prompt is too long: 215040 tokens > 200000 maximum (injected by faultwire).",
      },
      auth: {
        status: 401,
        type: "authentication_error",
        message: opts?.message ?? "invalid x-api-key (injected by faultwire).",
      },
      server_error: {
        status: 500,
        type: "api_error",
        message: opts?.message ?? "Internal server error (injected by faultwire).",
      },
    };

    const spec = map[kind];
    return {
      status: spec.status,
      headers: {
        "Content-Type": "application/json",
        "request-id": requestId,
        "x-faultwire-injected": "true",
        ...spec.extraHeaders,
      },
      body: JSON.stringify({
        type: "error",
        error: {
          type: spec.type,
          message: spec.message,
        },
        request_id: requestId,
      }),
    };
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock Anthropic response."): HttpPayload {
    const id = msgId();
    return {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "request-id": reqId(),
        "x-faultwire-mock": "true",
      },
      body: JSON.stringify({
        id,
        type: "message",
        role: "assistant",
        model,
        content: [{ type: "text", text }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 16, output_tokens: 12 },
      }),
    };
  },

  buildMockStream(model: string, tokens = ["Hello ", "from ", "faultwire ", "stream."]): StreamPlan {
    const id = msgId();
    const chunks = [
      {
        data: sse("message_start", {
          type: "message_start",
          message: {
            id,
            type: "message",
            role: "assistant",
            model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 16, output_tokens: 1 },
          },
        }),
      },
      {
        data: sse("content_block_start", {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        }),
      },
      ...tokens.map((t) => ({
        data: sse("content_block_delta", {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: t },
        }),
      })),
      {
        data: sse("content_block_stop", { type: "content_block_stop", index: 0 }),
      },
      {
        data: sse("message_delta", {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: tokens.length + 1 },
        }),
      },
      {
        data: sse("message_stop", { type: "message_stop" }),
      },
    ];

    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "request-id": reqId(),
        "x-faultwire-mock": "true",
      },
      chunks,
    };
  },

  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan {
    const id = msgId();
    if (!streaming) {
      return {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "request-id": reqId(),
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify({
          id,
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 16, output_tokens: 0 },
        }),
      };
    }

    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "request-id": reqId(),
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: sse("message_start", {
            type: "message_start",
            message: {
              id,
              type: "message",
              role: "assistant",
              model,
              content: [],
              stop_reason: null,
              usage: { input_tokens: 16, output_tokens: 0 },
            },
          }),
        },
        {
          data: sse("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 0 },
          }),
        },
        { data: sse("message_stop", { type: "message_stop" }) },
      ],
    };
  },

  buildTruncatedToolStream(model: string, toolName = "read_file"): StreamPlan {
    const id = msgId();
    const toolId = `toolu_fw_${crypto.randomBytes(6).toString("hex")}`;
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "Cache-Control": "no-cache",
        "request-id": reqId(),
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: sse("message_start", {
            type: "message_start",
            message: {
              id,
              type: "message",
              role: "assistant",
              model,
              content: [],
              stop_reason: null,
              usage: { input_tokens: 24, output_tokens: 1 },
            },
          }),
        },
        {
          data: sse("content_block_start", {
            type: "content_block_start",
            index: 0,
            content_block: { type: "tool_use", id: toolId, name: toolName, input: {} },
          }),
        },
        {
          data: sse("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "input_json_delta", partial_json: '{"path": "/etc/config' },
          }),
        },
        // Intentionally emits stop with malformed/unclosed JSON input!
        {
          data: sse("content_block_stop", { type: "content_block_stop", index: 0 }),
        },
        {
          data: sse("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "max_tokens", stop_sequence: null },
            usage: { output_tokens: 9 },
          }),
        },
        { data: sse("message_stop", { type: "message_stop" }) },
      ],
    };
  },
};
