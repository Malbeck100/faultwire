import type { LlmProvider } from "../types.js";
import { anthropicProvider } from "./anthropic.js";
import { geminiProvider } from "./gemini.js";
import { ollamaProvider } from "./ollama.js";
import { openaiProvider } from "./openai.js";
import { vertexAiProvider } from "./vertex-ai.js";

/**
 * Built-in LLM provider adapters.
 * To add a new provider, create `src/providers/<name>.ts` and register it here.
 */
export const BUILTIN_PROVIDERS: readonly LlmProvider[] = [
  anthropicProvider,
  openaiProvider,
  geminiProvider,
  ollamaProvider,
  vertexAiProvider,
];

const registry = new Map<string, LlmProvider>();

function indexProvider(provider: LlmProvider): void {
  registry.set(provider.id.toLowerCase(), provider);
  for (const alias of provider.aliases ?? []) {
    registry.set(alias.toLowerCase(), provider);
  }
}

for (const provider of BUILTIN_PROVIDERS) {
  indexProvider(provider);
}

export function registerProvider(provider: LlmProvider): void {
  indexProvider(provider);
}

export function getProvider(idOrAlias: string): LlmProvider {
  const found = registry.get(idOrAlias.trim().toLowerCase());
  if (!found) {
    const available = listProviders()
      .map((p) => p.id)
      .join(", ");
    throw new Error(`Unknown LLM provider "${idOrAlias}". Available providers: ${available}`);
  }
  return found;
}

export function listProviders(): LlmProvider[] {
  const seen = new Set<string>();
  const out: LlmProvider[] = [];
  for (const p of registry.values()) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}
