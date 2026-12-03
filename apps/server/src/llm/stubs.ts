import type { LlmProvider } from "./types.js";

function notConfigured(providerName: string): LlmProvider {
  const fail = async () => {
    throw new Error(`${providerName} provider is not configured`);
  };
  return { classify: fail, act: fail };
}

export const anthropicProvider = notConfigured("Anthropic");
export const openaiProvider = notConfigured("OpenAI");
export const ollamaProvider = notConfigured("Ollama");
