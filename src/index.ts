export { attachMcpFaultPipe, MCP_SCENARIOS, runMcpProxy } from "./engine/mcp.js";
export type { McpPipeContext } from "./engine/mcp.js";
export { startFaultProxy } from "./engine/proxy.js";

export { anthropicProvider } from "./providers/anthropic.js";
export { geminiProvider } from "./providers/gemini.js";
export {
  BUILTIN_PROVIDERS,
  getProvider,
  listProviders,
  registerProvider,
} from "./providers/index.js";
export { ollamaProvider } from "./providers/ollama.js";
export { openaiProvider } from "./providers/openai.js";

export { auth401Scenario } from "./scenarios/auth-401.js";
export { contentFilterStopScenario } from "./scenarios/content-filter-stop.js";
export { contextLength400Scenario } from "./scenarios/context-length-400.js";
export { emptyResponseScenario } from "./scenarios/empty-response.js";
export { hallucinatedToolNameScenario } from "./scenarios/hallucinated-tool-name.js";
export { http502HtmlGatewayScenario } from "./scenarios/http-502-html-gateway.js";
export {
  BUILTIN_SCENARIOS,
  getScenario,
  listScenarios,
  registerScenario,
} from "./scenarios/index.js";
export { overloaded529Scenario } from "./scenarios/overloaded-529.js";
export { rateLimit429Scenario } from "./scenarios/rate-limit-429.js";
export { slowTtftScenario } from "./scenarios/slow-ttft.js";
export { sseDropMidStreamScenario } from "./scenarios/sse-drop-mid-stream.js";
export { truncatedToolJsonScenario } from "./scenarios/truncated-tool-json.js";

export type {
  FaultAction,
  FaultEvent,
  FaultProxyOptions,
  FaultScenario,
  HeaderMap,
  HttpPayload,
  LlmProvider,
  McpFaultScenarioId,
  McpProxyOptions,
  ProviderErrorKind,
  ProxyStats,
  RunningFaultProxy,
  ScenarioConfig,
  ScenarioContext,
  StreamChunk,
  StreamPlan,
} from "./types.js";
