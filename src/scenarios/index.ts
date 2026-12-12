import type { FaultScenario } from "../types.js";
import { auth401Scenario } from "./auth-401.js";
import { contentFilterStopScenario } from "./content-filter-stop.js";
import { contextLength400Scenario } from "./context-length-400.js";
import { emptyResponseScenario } from "./empty-response.js";
import { hallucinatedToolNameScenario } from "./hallucinated-tool-name.js";
import { http502HtmlGatewayScenario } from "./http-502-html-gateway.js";
import { overloaded529Scenario } from "./overloaded-529.js";
import { rateLimit429Scenario } from "./rate-limit-429.js";
import { slowTtftScenario } from "./slow-ttft.js";
import { sseDropMidStreamScenario } from "./sse-drop-mid-stream.js";
import { truncatedToolJsonScenario } from "./truncated-tool-json.js";

/**
 * Built-in LLM HTTP/SSE fault scenarios.
 * To add a new scenario, create `src/scenarios/<name>.ts` and register it here.
 */
export const BUILTIN_SCENARIOS: readonly FaultScenario[] = [
  rateLimit429Scenario,
  overloaded529Scenario,
  contextLength400Scenario,
  auth401Scenario,
  sseDropMidStreamScenario,
  truncatedToolJsonScenario,
  slowTtftScenario,
  emptyResponseScenario,
  http502HtmlGatewayScenario,
  contentFilterStopScenario,
  hallucinatedToolNameScenario,
];

const registry = new Map<string, FaultScenario>();

function indexScenario(scenario: FaultScenario): void {
  registry.set(scenario.id.toLowerCase(), scenario);
  for (const alias of scenario.aliases ?? []) {
    registry.set(alias.toLowerCase(), scenario);
  }
}

for (const scenario of BUILTIN_SCENARIOS) {
  indexScenario(scenario);
}

export function registerScenario(scenario: FaultScenario): void {
  indexScenario(scenario);
}

export function getScenario(idOrAlias: string): FaultScenario {
  const found = registry.get(idOrAlias.trim().toLowerCase());
  if (!found) {
    const available = listScenarios()
      .map((s) => s.id)
      .join(", ");
    throw new Error(`Unknown fault scenario "${idOrAlias}". Available scenarios: ${available}`);
  }
  return found;
}

export function listScenarios(): FaultScenario[] {
  const seen = new Set<string>();
  const out: FaultScenario[] = [];
  for (const s of registry.values()) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}
