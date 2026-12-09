import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";

function parseJsonSafe(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export const ollamaProvider: LlmProvider = {
  id: "ollama",
  name: "Ollama (Local Chat/Generate NDJSON)",
  aliases: ["local"],
  defaultUpstream: "http://127.0.0.1:11434",
  baseUrlEnvVar: "OLLAMA_HOST",
  docsUrl: "https://github.com/ollama/ollama/blob/main/docs/api.md",
  streamContentType: "application/x-ndjson",

  isStreamingRequest(_url: string, bodyText: string): boolean {
    // Ollama defaults to streaming=true unless explicitly set to false
    const parsed = parseJsonSafe(bodyText);
    return parsed?.["stream"] !== false;
  },

  extractModel(_url: string, bodyText: string): string {
    const model = parseJsonSafe(bodyText)?.["model"];
    return typeof model === "string" && model.length > 0 ? model : "llama3.2";
  },

  buildError(kind: ProviderErrorKind, opts): HttpPayload {
    const map: Record<ProviderErrorKind, { status: number; message: string }> = {
      rate_limit: {
        status: 429,
        message: opts?.message ?? "too many concurrent requests (injected by faultwire)",
      },
      overloaded: {
        status: 503,
        message: opts?.message ?? "server busy, maximum queue length exceeded (injected by faultwire)",
      },
      context_length: {
        status: 400,
        message: opts?.message ?? "context length exceeded (injected by faultwire)",
      },
      auth: {
        status: 401,
        message: opts?.message ?? "unauthorized (injected by faultwire)",
      },
      server_error: {
        status: 500,
        message: opts?.message ?? "llama runner process has terminated (injected by faultwire)",
      },
    };
    const spec = map[kind];
    return {
      status: spec.status,
      headers: {
        "Content-Type": "application/json",
        "x-faultwire-injected": "true",
      },
      body: JSON.stringify({ error: spec.message }),
    };
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock Ollama response."): HttpPayload {
    return {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-faultwire-mock": "true",
      },
      body: JSON.stringify({
        model,
        created_at: new Date().toISOString(),
        message: { role: "assistant", content: text },
        done: true,
        done_reason: "stop",
      }),
    };
  },

  buildMockStream(model: string, tokens = ["Hello ", "from ", "faultwire ", "stream."]): StreamPlan {
    const nowIso = new Date().toISOString();
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "x-faultwire-mock": "true",
      },
      chunks: [
        ...tokens.map((t) => ({
          data: `${JSON.stringify({
            model,
            created_at: nowIso,
            message: { role: "assistant", content: t },
            done: false,
          })}\n`,
        })),
        {
          data: `${JSON.stringify({
            model,
            created_at: nowIso,
            message: { role: "assistant", content: "" },
            done: true,
            done_reason: "stop",
          })}\n`,
        },
      ],
    };
  },

  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan {
    const line = JSON.stringify({
      model,
      created_at: new Date().toISOString(),
      message: { role: "assistant", content: "" },
      done: true,
      done_reason: "stop",
    });
    if (!streaming) {
      return {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-faultwire-injected": "true",
        },
        body: line,
      };
    }
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "x-faultwire-injected": "true",
      },
      chunks: [{ data: `${line}\n` }],
    };
  },

  buildTruncatedToolStream(model: string, toolName = "read_file"): StreamPlan {
    return {
      status: 200,
      headers: {
        "Content-Type": this.streamContentType,
        "x-faultwire-injected": "true",
      },
      chunks: [
        {
          data: `{"model":"${model}","message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"${toolName}","arguments":{"path":"/etc/con\n`,
        },
      ],
    };
  },
};
