import { z } from "zod";
import { BridgeError, callBridge, type BridgeModel, type BridgeStatus, type CallBridge } from "./bridge";
import { ProviderError, type ProviderFailure } from "./errors";
import { generationPrompt, gradingPrompt, type Prompt } from "./prompts";
import { generatedWordSchema, gradeSchema, type GeneratedWord, type Grade, type LlmProvider } from "./types";

const PASSTHROUGH: readonly string[] = ["chatgpt_login", "chatgpt_ineligible", "chatgpt_limit", "chatgpt_model"];

function mapReason(reason: string): ProviderFailure {
  if (PASSTHROUGH.includes(reason)) return reason as ProviderFailure;
  if (reason === "desktop_only") return "chatgpt_desktop_only";
  return reason === "rejected" ? "rejected" : "unavailable";
}

export function createChatgptProvider({ model, call = callBridge }: { model: string | null; call?: CallBridge }): LlmProvider {
  async function ask(schema: z.ZodType, name: "word" | "grade", prompt: Prompt): Promise<unknown> {
    try {
      const status = await call<BridgeStatus>("status");
      if (status.state !== "connected") throw new ProviderError("chatgpt_login");
      let models: BridgeModel[] = status.models ?? [];
      if (models.length === 0) models = await call<BridgeModel[]>("refreshModels");
      const slug = model ?? models[0]?.slug;
      if (!slug || !models.some((m) => m.slug === slug)) throw new ProviderError("chatgpt_model");
      // Same as claudeArgs: drop zod's draft 2020-12 `$schema` URI.
      const jsonSchema: Record<string, unknown> = { ...z.toJSONSchema(schema) };
      delete jsonSchema.$schema;
      const text = await call<string>("respond", {
        model: slug,
        instructions: `${prompt.system}\n\nReply with only a JSON object matching this JSON Schema, no prose, no code fences:\n${JSON.stringify(jsonSchema)}`,
        input: prompt.user,
        format: { type: "json_schema", name, strict: false, schema: jsonSchema },
      });
      try {
        return JSON.parse(text);
      } catch {
        return text; // services' zod rejects it as invalid_output
      }
    } catch (cause) {
      if (cause instanceof BridgeError) throw new ProviderError(mapReason(cause.reason), { cause });
      throw cause;
    }
  }
  return {
    generateWord: async (input) => (await ask(generatedWordSchema, "word", generationPrompt(input))) as GeneratedWord,
    gradeAnswer: async (input) => (await ask(gradeSchema, "grade", gradingPrompt(input))) as Grade,
  };
}
