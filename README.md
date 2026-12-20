# faultwire

[![CI](https://github.com/Malbeck100/faultwire/actions/workflows/ci.yml/badge.svg)](https://github.com/Malbeck100/faultwire/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

**Deterministic chaos & fault-injection proxy for LLM HTTP/SSE APIs and MCP `stdio` servers.**

Test how your AI agent handles **Anthropic `529 overloaded_error`**, **HTTP `429` + `Retry-After`**, **mid-stream SSE TCP drops**, **truncated tool-call JSON**, **slow TTFT spikes**, and **crashing or malformed MCP `stdio` servers** — deterministically, offline, and at **\$0 API cost** in CI.

- **Zero runtime dependencies** — pure Node.js (`node:http`, `node:stream`, `node:child_process`).
- **Works with any language or SDK** — Python (`anthropic`, `openai`, `pydantic-ai`, `litellm`), TypeScript, Go, Rust: just set `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` or wrap your MCP server command.
- **Offline CI mode (`--offline`) OR live upstream pass-through** — plus `GET /_faultwire/stats` and `POST /_faultwire/reset` for exact retry-count assertions.

---

## Try It in 5 Seconds

Watch `faultwire` inject two authentic Anthropic `529 overloaded_error` responses followed by a clean `200 OK` mock recovery — zero API key required:

```bash
npx faultwire smoke --provider anthropic --scenario overloaded-529 --fail-first 2
```

```text
faultwire smoke anthropic × overloaded-529 (fail-first=2, offline)

  #1 FAULT HTTP 529  {"type":"error","error":{"type":"overloaded_error","message":"Overloaded (injected by faultwire)."},"request_id":"req_fw_..."}
  #2 FAULT HTTP 529  {"type":"error","error":{"type":"overloaded_error","message":"Overloaded (injected by faultwire)."},"request_id":"req_fw_..."}
  #3 OK    HTTP 200  {"id":"msg_fw_...","type":"message","role":"assistant","model":"demo-model","content":[{"type":"text","text":"Hello from faultwire mock Anthropic response."}],...}

  Stats: 3 total, 2 faults injected, 1 succeeded
```

---

## 1. LLM HTTP/SSE Chaos Proxy (`faultwire proxy`)

Point any SDK at `http://127.0.0.1:8787`:

```bash
# Offline retry test ($0): fail first 2 requests with Anthropic 529, succeed on 3rd
npx faultwire proxy --provider anthropic --scenario overloaded-529 --fail-first 2 --offline
# Then run your app/tests with: ANTHROPIC_BASE_URL=http://127.0.0.1:8787

# Test truncated tool_use JSON recovery on OpenAI streams
npx faultwire proxy --provider openai --scenario truncated-tool-json --tool-name read_file --offline

# Inject real TCP socket drops mid-SSE in front of the live OpenAI API (every 2nd request)
npx faultwire proxy --provider openai --scenario sse-drop-mid-stream --every 2

# Deterministic probabilistic chaos (reproducible across CI runs with --seed)
npx faultwire proxy --provider gemini --scenario rate-limit-429 --probability 0.3 --seed 1337 --offline
```

**CI Control Endpoints:**
- `GET http://127.0.0.1:8787/_faultwire/stats` — JSON telemetry (`totalRequests`, `faultsInjected`, `passedThrough`, `events`)
- `POST http://127.0.0.1:8787/_faultwire/reset` — reset counters & PRNG seed between test cases

---

## 2. MCP `stdio` Fault Wrapper (`faultwire mcp`)

Wrap **any** MCP `stdio` server (Node, Python, Go, Rust) transparently. Logs go to `stderr` so `stdout` remains pure JSON-RPC 2.0:

```bash
# Return JSON-RPC -32603 on the first call to `read_file`, then pass through normally
npx faultwire mcp --scenario tool-error --fail-first 1 --match-tool read_file -- node my-mcp-server.js

# Kill the downstream MCP server mid-tool-call to test client reconnection
npx faultwire mcp --scenario crash-mid-call -- python my_mcp_server.py

# Inject schema drift into `tools/list` responses
npx faultwire mcp --scenario schema-drift -- npx -y @modelcontextprotocol/server-filesystem .
```

**Built-in MCP Scenarios:** `tool-error`, `tool-is-error`, `malformed-jsonrpc`, `slow-tool`, `tool-timeout`, `crash-mid-call`, `schema-drift`.

---

## 3. Programmatic TypeScript / Node Test SDK

```ts
import { startFaultProxy } from "faultwire";

const proxy = await startFaultProxy({
  provider: "anthropic",
  scenario: "rate-limit-429",
  port: 0,
  offline: true,
  failFirst: 2,
});

try {
  // Point your Anthropic client at proxy.url and verify it retries twice and succeeds!
  console.log(proxy.url, proxy.stats());
} finally {
  await proxy.close();
}
```

---

## Supported LLM Providers

| Provider | ID / Aliases | Env Var | Streaming Wire Format |
| --- | --- | --- | --- |
| **Anthropic (Messages API)** | `anthropic`, `claude` | `ANTHROPIC_BASE_URL` | SSE (`event:` + `data:`) |
| **OpenAI (Chat Completions)** | `openai`, `gpt`, `openai-chat` | `OPENAI_BASE_URL` | SSE (`data:` + `[DONE]`) |
| **Google Gemini** | `gemini`, `google` | `GEMINI_API_BASE_URL` | SSE (`candidates`) |
| **Ollama** | `ollama`, `local` | `OLLAMA_HOST` | NDJSON (`application/x-ndjson`) |

## Built-in HTTP/SSE Fault Scenarios

| Scenario | Aliases | What It Reproduces |
| --- | --- | --- |
| `rate-limit-429` | `429`, `rate-limit` | Provider-authentic HTTP `429` + `Retry-After` header |
| `overloaded-529` | `529`, `overloaded`, `503` | Anthropic `529 overloaded_error` / provider `503` overload |
| `context-length-400` | `context-length`, `400` | Context window exceeded `400` error envelope |
| `auth-401` | `401`, `auth` | Invalid/expired API key `401` error envelope |
| `sse-drop-mid-stream` | `sse-drop`, `stream-drop` | Emits N real upstream SSE/NDJSON frames (or mock chunks in `--offline`), then abruptly kills TCP socket |
| `truncated-tool-json` | `bad-tool-json`, `tool-truncation` | Streams half a tool-call JSON argument string that fails `JSON.parse` |
| `slow-ttft` | `latency`, `ttft` | Deterministic Time-To-First-Token delay (`--delay-ms`) |
| `empty-response` | `empty` | HTTP `200 OK` with zero content blocks / empty choices |
| `http-502-html-gateway` | `502`, `html-502`, `bad-gateway` | HTTP `502 Bad Gateway` with `text/html` error page instead of JSON |
| `content-filter-stop` | `content-filter`, `safety-stop`, `refusal` | Streams 2–3 valid text chunks, then stops early with `content_filter` / `refusal` / `SAFETY` |
| `partial-utf8-chunk` | — | Splits the bytes of `é`, `漢` and `😀` across HTTP writes without truncating the stream |

Try `npx faultwire proxy --provider openai --scenario partial-utf8-chunk --offline`
with a streaming client. The decoded text should be `Café 漢字 😀`. A replacement
character (`�`) can mean that the client decoded each read independently. Writes
are separated by 10 ms at each split. Increase `--chunk-delay-ms` if a client
buffers them together. Network reads need not match writes. Non-streaming
requests receive a normal mock response.

---

## Add a Provider or Fault Scenario in 10 Minutes

```bash
npm run new-provider -- bedrock
npm run new-scenario -- partial-utf8-chunk
```

Check out the open [`provider`](https://github.com/Malbeck100/faultwire/labels/provider) and [`scenario`](https://github.com/Malbeck100/faultwire/labels/scenario) `good first issue` tickets and [CONTRIBUTING.md](CONTRIBUTING.md)!

## License

[MIT](LICENSE)
