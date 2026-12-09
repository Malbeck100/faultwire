# Contributing to `faultwire`

Thanks for helping make AI agents and MCP tooling resilient! `faultwire` is built around two clean, 1-file plugin surfaces with **zero runtime dependencies** (`node:http`, `node:stream`, `node:child_process`, `node:test`).

## Quickstart

```bash
git clone https://github.com/Malbeck100/faultwire.git
cd faultwire
npm install
npm run typecheck
npm test
```

---

## Option A: Add an LLM Provider Adapter (10–15 min)

Check the open [`provider`](https://github.com/Malbeck100/faultwire/labels/provider) issues (Bedrock, OpenAI Responses API, Azure OpenAI, Groq, Mistral, DeepSeek, Cohere, OpenRouter, xAI, vLLM, etc.).

1. Scaffold the provider and test file:
   ```bash
   npm run new-provider -- groq
   ```
2. Implement the provider's official error envelopes (`429`, `503/529`, `400`, `401`, `500`), streaming chunks, empty completion, and truncated tool-call stream in `src/providers/<id>.ts`.
3. Register it in `src/providers/index.ts`, re-export in `src/index.ts`, and add a row to `README.md`.
4. Run `npm run typecheck && npm test` — the universal contract tests in `test/providers.test.ts` and `test/scenarios.test.ts` automatically test your provider against every fault scenario!

---

## Option B: Add a Fault Scenario (10–15 min)

Check the open [`scenario`](https://github.com/Malbeck100/faultwire/labels/scenario) issues (`partial-utf8-chunk`, `duplicate-tool-call-id`, `hallucinated-tool-name`, `content-filter-stop`, `quota-exceeded-402`, `sse-keepalive-stall`, etc.).

1. Scaffold the scenario and test file:
   ```bash
   npm run new-scenario -- quota-exceeded-402
   ```
2. Implement `execute(ctx)` in `src/scenarios/<id>.ts`.
3. Register it in `src/scenarios/index.ts`, re-export in `src/index.ts`, and add it to `README.md`.
4. Run `npm run typecheck && npm test`.

---

## Option C: MCP Fault Scenarios & Protocol Improvements

See `src/engine/mcp.ts` and `test/mcp.test.ts` — PRs adding new MCP stdio or Streamable HTTP fault modes are very welcome!
