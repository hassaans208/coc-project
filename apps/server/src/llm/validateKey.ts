import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText } from "ai";

/** One minimal, cheap call to confirm a BYO key actually authenticates. */
export async function validateProviderKey(provider: string, apiKey: string): Promise<boolean> {
  if (provider !== "google") {
    throw new Error(`Key validation not implemented for provider "${provider}"`);
  }
  const modelName = process.env.GEMINI_MODEL;
  if (!modelName) throw new Error("GEMINI_MODEL is not set");

  const google = createGoogleGenerativeAI({ apiKey });
  try {
    await generateText({ model: google(modelName), prompt: "ping" });
    return true;
  } catch {
    return false;
  }
}
