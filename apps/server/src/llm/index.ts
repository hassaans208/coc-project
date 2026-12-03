import { geminiProvider } from "./gemini.js";
import { mockProvider } from "./mock.js";
import { anthropicProvider, ollamaProvider, openaiProvider } from "./stubs.js";
import type { LlmProvider } from "./types.js";

export type { ActInput, AgentAction, ClassifyInput, ClassifyResult, LlmProvider } from "./types.js";

const liveProvidersByName: Record<string, LlmProvider> = {
  google: geminiProvider,
  anthropic: anthropicProvider,
  openai: openaiProvider,
  ollama: ollamaProvider,
};

/** LLM_MODE=mock overrides whatever provider a recruit is configured with. */
export function getLlmProvider(providerName: string = "google"): LlmProvider {
  if (process.env.LLM_MODE === "mock") {
    return mockProvider;
  }
  const provider = liveProvidersByName[providerName];
  if (!provider) {
    throw new Error(`Unknown provider: ${providerName}`);
  }
  return provider;
}
