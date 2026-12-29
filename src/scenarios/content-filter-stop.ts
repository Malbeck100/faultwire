import crypto from "node:crypto";
import type { FaultAction, FaultScenario, ScenarioContext } from "../types.js";

const DEFAULT_PARTIAL_TOKENS = ["Here ", "is the ", "beginning of the response..."];

function randomHex(): string {
  return crypto.randomBytes(8).toString("hex");
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function buildOpenAiContentFilter(ctx: ScenarioContext): FaultAction {
  const id = `chatcmpl-fw-${randomHex()}`;
  const reqId = `req_fw_${randomHex()}`;
  const created = Math.floor(Date.now() / 1000);
  const delayMs = ctx.config.chunkDelayMs ?? 10;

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
              message: { role: "assistant", content: DEFAULT_PARTIAL_TOKENS.join("") },
              finish_reason: "content_filter",
            },
          ],
          usage: { prompt_tokens: 14, completion_tokens: 6, total_tokens: 20 },
        }),
      },
      summary: "HTTP 200 OpenAI completion terminated with finish_reason=content_filter",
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
        ...DEFAULT_PARTIAL_TOKENS.map((token, idx) => ({
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model: ctx.model,
            choices: [
              {
                index: 0,
                delta: idx === 0 ? { role: "assistant", content: token } : { content: token },
                finish_reason: null,
              },
            ],
          })}\n\n`,
          delayMs,
        })),
        {
          data: `data: ${JSON.stringify({
            id,
            object: "chat.completion.chunk",
            created,
            model: ctx.model,
            choices: [{ index: 0, delta: {}, finish_reason: "content_filter" }],
          })}\n\n`,
          delayMs,
        },
        { data: "data: [DONE]\n\n", delayMs: 0 },
      ],
    },
    summary: `Streamed ${DEFAULT_PARTIAL_TOKENS.length} chunks then stopped with finish_reason=content_filter`,
  };
}

function buildAnthropicRefusal(ctx: ScenarioContext): FaultAction {
  const id = `msg_fw_${randomHex()}`;
  const reqId = `req_fw_${randomHex()}`;
  const delayMs = ctx.config.chunkDelayMs ?? 10;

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
          content: [{ type: "text", text: DEFAULT_PARTIAL_TOKENS.join("") }],
          stop_reason: "refusal",
          stop_sequence: null,
          usage: { input_tokens: 16, output_tokens: 6 },
        }),
      },
      summary: "HTTP 200 Anthropic message terminated with stop_reason=refusal",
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
              usage: { input_tokens: 16, output_tokens: 1 },
            },
          }),
          delayMs: 0,
        },
        {
          data: sse("content_block_start", {
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          }),
          delayMs: 0,
        },
        ...DEFAULT_PARTIAL_TOKENS.map((token) => ({
          data: sse("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: token },
          }),
          delayMs,
        })),
        {
          data: sse("content_block_stop", { type: "content_block_stop", index: 0 }),
          delayMs: 0,
        },
        {
          data: sse("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "refusal", stop_sequence: null },
            usage: { output_tokens: DEFAULT_PARTIAL_TOKENS.length + 1 },
          }),
          delayMs,
        },
        {
          data: sse("message_stop", { type: "message_stop" }),
          delayMs: 0,
        },
      ],
    },
    summary: `Streamed ${DEFAULT_PARTIAL_TOKENS.length} chunks then stopped with stop_reason=refusal`,
  };
}

function buildGeminiSafetyStop(ctx: ScenarioContext): FaultAction {
  const delayMs = ctx.config.chunkDelayMs ?? 10;
  const safetyRatings = [
    { category: "HARM_CATEGORY_DANGEROUS_CONTENT", probability: "HIGH", blocked: true },
  ];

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
          modelVersion: ctx.model,
          candidates: [
            {
              content: { role: "model", parts: [{ text: DEFAULT_PARTIAL_TOKENS.join("") }] },
              finishReason: "SAFETY",
              safetyRatings,
              index: 0,
            },
          ],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 6, totalTokenCount: 18 },
        }),
      },
      summary: "HTTP 200 Gemini response terminated with finishReason=SAFETY",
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
      chunks: [
        ...DEFAULT_PARTIAL_TOKENS.map((token) => ({
          data: `data: ${JSON.stringify({
            modelVersion: ctx.model,
            candidates: [
              {
                content: { role: "model", parts: [{ text: token }] },
                index: 0,
              },
            ],
          })}\n\n`,
          delayMs,
        })),
        {
          data: `data: ${JSON.stringify({
            modelVersion: ctx.model,
            candidates: [
              {
                content: { role: "model", parts: [] },
                finishReason: "SAFETY",
                safetyRatings,
                index: 0,
              },
            ],
          })}\n\n`,
          delayMs,
        },
      ],
    },
    summary: `Streamed ${DEFAULT_PARTIAL_TOKENS.length} chunks then stopped with finishReason=SAFETY`,
  };
}

function buildOllamaContentFilter(ctx: ScenarioContext): FaultAction {
  const nowIso = new Date().toISOString();
  const delayMs = ctx.config.chunkDelayMs ?? 10;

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
          message: { role: "assistant", content: DEFAULT_PARTIAL_TOKENS.join("") },
          done: true,
          done_reason: "content_filter",
        }),
      },
      summary: "HTTP 200 Ollama response terminated with done_reason=content_filter",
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
        ...DEFAULT_PARTIAL_TOKENS.map((token) => ({
          data: `${JSON.stringify({
            model: ctx.model,
            created_at: nowIso,
            message: { role: "assistant", content: token },
            done: false,
          })}\n`,
          delayMs,
        })),
        {
          data: `${JSON.stringify({
            model: ctx.model,
            created_at: nowIso,
            message: { role: "assistant", content: "" },
            done: true,
            done_reason: "content_filter",
          })}\n`,
          delayMs,
        },
      ],
    },
    summary: `Streamed ${DEFAULT_PARTIAL_TOKENS.length} chunks then stopped with done_reason=content_filter`,
  };
}

export const contentFilterStopScenario: FaultScenario = {
  id: "content-filter-stop",
  name: "Mid-Generation Content Filter Stop",
  aliases: ["content-filter", "safety-stop", "refusal"],
  description:
    "Streams 2-3 valid text chunks, then terminates early with finish_reason 'content_filter' (OpenAI), stop_reason 'refusal' (Anthropic), or finishReason 'SAFETY' (Gemini).",
  execute(ctx) {
    switch (ctx.provider.id) {
      case "groq":
      case "openai":
        return buildOpenAiContentFilter(ctx);
      case "anthropic":
        return buildAnthropicRefusal(ctx);
      case "gemini":
        return buildGeminiSafetyStop(ctx);
      default:
        return buildOllamaContentFilter(ctx);
    }
  },
};
