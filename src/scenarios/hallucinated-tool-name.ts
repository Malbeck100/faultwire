import crypto from "node:crypto";
import type { FaultAction, FaultScenario, ScenarioContext } from "../types.js";

const DEFAULT_TOOL_NAME = "nonexistent_tool_faultwire";
const DEFAULT_TOOL_ARGS = { query: "faultwire-check" };

function randomHex(): string {
  return crypto.randomBytes(8).toString("hex");
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function buildOpenAiHallucinatedTool(ctx: ScenarioContext, toolName: string): FaultAction {
  const id = `chatcmpl-fw-${randomHex()}`;
  const callId = `call_fw_${randomHex()}`;
  const reqId = `req_fw_${randomHex()}`;
  const created = Math.floor(Date.now() / 1000);
  const delayMs = ctx.config.chunkDelayMs ?? 10;
  const serializedArgs = JSON.stringify(DEFAULT_TOOL_ARGS);

  if (!ctx.streaming) {
    return {
      type: "response",
      payload: {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-request-id": reqId,
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify({
          id,
          object: "chat.completion",
          created,
          model: ctx.model,
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: callId,
                    type: "function",
                    function: { name: toolName, arguments: serializedArgs },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
          usage: { prompt_tokens: 18, completion_tokens: 12, total_tokens: 30 },
        }),
      },
      summary: `HTTP 200 OpenAI tool call referencing unknown tool "${toolName}"`,
    };
  }

  return {
    type: "stream",
    plan: {
      status: 200,
      headers: {
        "Content-Type": ctx.provider.streamContentType,
        "Cache-Control": "no-cache",
        "x-request-id": reqId,
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model: ctx.model,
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
                      function: { name: toolName, arguments: "" },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
          delayMs: 0,
        },
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model: ctx.model,
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: serializedArgs } }],
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
          delayMs,
        },
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model: ctx.model,
            choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
          })}\n\n`,
          delayMs,
        },
        { data: "data: [DONE]\n\n", delayMs: 0 },
      ],
    },
    summary: `Streamed OpenAI tool call referencing unknown tool "${toolName}"`,
  };
}

function buildAnthropicHallucinatedTool(ctx: ScenarioContext, toolName: string): FaultAction {
  const id = `msg_fw_${randomHex()}`;
  const toolUseId = `toolu_fw_${randomHex()}`;
  const reqId = `req_fw_${randomHex()}`;
  const delayMs = ctx.config.chunkDelayMs ?? 10;
  const serializedArgs = JSON.stringify(DEFAULT_TOOL_ARGS);

  if (!ctx.streaming) {
    return {
      type: "response",
      payload: {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "request-id": reqId,
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify({
          id,
          type: "message",
          role: "assistant",
          model: ctx.model,
          content: [
            {
              type: "tool_use",
              id: toolUseId,
              name: toolName,
              input: DEFAULT_TOOL_ARGS,
            },
          ],
          stop_reason: "tool_use",
          stop_sequence: null,
          usage: { input_tokens: 18, output_tokens: 14 },
        }),
      },
      summary: `HTTP 200 Anthropic tool_use referencing unknown tool "${toolName}"`,
    };
  }

  return {
    type: "stream",
    plan: {
      status: 200,
      headers: {
        "Content-Type": ctx.provider.streamContentType,
        "Cache-Control": "no-cache",
        "request-id": reqId,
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
              model: ctx.model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 18, output_tokens: 1 },
            },
          }),
          delayMs: 0,
        },
        {
          data: sse("content_block_start", {
            type: "content_block_start",
            index: 0,
            content_block: { type: "tool_use", id: toolUseId, name: toolName, input: {} },
          }),
          delayMs: 0,
        },
        {
          data: sse("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "input_json_delta", partial_json: serializedArgs },
          }),
          delayMs,
        },
        {
          data: sse("content_block_stop", { type: "content_block_stop", index: 0 }),
          delayMs: 0,
        },
        {
          data: sse("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "tool_use", stop_sequence: null },
            usage: { output_tokens: 14 },
          }),
          delayMs,
        },
        {
          data: sse("message_stop", { type: "message_stop" }),
          delayMs: 0,
        },
      ],
    },
    summary: `Streamed Anthropic tool_use referencing unknown tool "${toolName}"`,
  };
}

function buildGeminiHallucinatedTool(ctx: ScenarioContext, toolName: string): FaultAction {
  const delayMs = ctx.config.chunkDelayMs ?? 10;
  const payload = {
    modelVersion: ctx.model,
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ functionCall: { name: toolName, args: DEFAULT_TOOL_ARGS } }],
        },
        finishReason: "STOP",
        index: 0,
      },
    ],
    usageMetadata: { promptTokenCount: 16, candidatesTokenCount: 10, totalTokenCount: 26 },
  };

  if (!ctx.streaming) {
    return {
      type: "response",
      payload: {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify(payload),
      },
      summary: `HTTP 200 Gemini functionCall referencing unknown tool "${toolName}"`,
    };
  }

  return {
    type: "stream",
    plan: {
      status: 200,
      headers: {
        "Content-Type": ctx.provider.streamContentType,
        "Cache-Control": "no-cache",
        "x-faultwire-injected": "true",
      },
      chunks: [{ data: `data: ${JSON.stringify(payload)}\n\n`, delayMs }],
    },
    summary: `Streamed Gemini functionCall referencing unknown tool "${toolName}"`,
  };
}

function buildOllamaHallucinatedTool(ctx: ScenarioContext, toolName: string): FaultAction {
  const nowIso = new Date().toISOString();
  const delayMs = ctx.config.chunkDelayMs ?? 10;
  const message = {
    role: "assistant",
    content: "",
    tool_calls: [{ function: { name: toolName, arguments: DEFAULT_TOOL_ARGS } }],
  };

  if (!ctx.streaming) {
    return {
      type: "response",
      payload: {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-faultwire-injected": "true",
        },
        body: JSON.stringify({
          model: ctx.model,
          created_at: nowIso,
          message,
          done: true,
          done_reason: "stop",
        }),
      },
      summary: `HTTP 200 Ollama tool_calls referencing unknown tool "${toolName}"`,
    };
  }

  return {
    type: "stream",
    plan: {
      status: 200,
      headers: {
        "Content-Type": ctx.provider.streamContentType,
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: `${JSON.stringify({
            model: ctx.model,
            created_at: nowIso,
            message,
            done: false,
          })}\n`,
          delayMs: 0,
        },
        {
          data: `${JSON.stringify({
            model: ctx.model,
            created_at: nowIso,
            message: { role: "assistant", content: "" },
            done: true,
            done_reason: "stop",
          })}\n`,
          delayMs,
        },
      ],
    },
    summary: `Streamed Ollama tool_calls referencing unknown tool "${toolName}"`,
  };
}

export const hallucinatedToolNameScenario: FaultScenario = {
  id: "hallucinated-tool-name",
  name: "Unknown / Hallucinated Tool Name Response",
  aliases: ["hallucinated-tool", "unknown-tool"],
  description:
    "Returns a valid tool call referencing a non-existent tool name ('nonexistent_tool_faultwire') to test agent recovery from hallucinated tools.",
  execute(ctx) {
    const toolName = ctx.config.toolName ?? DEFAULT_TOOL_NAME;
    switch (ctx.provider.id) {
      case "openai":
        return buildOpenAiHallucinatedTool(ctx, toolName);
      case "anthropic":
        return buildAnthropicHallucinatedTool(ctx, toolName);
      case "gemini":
        return buildGeminiHallucinatedTool(ctx, toolName);
      default:
        return buildOllamaHallucinatedTool(ctx, toolName);
    }
  },
};
