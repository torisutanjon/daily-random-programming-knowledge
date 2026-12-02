import type { Settings } from "../domain/settings";
import type { Word } from "../domain/types";
import { createAnthropicClient, createAnthropicProvider } from "./anthropic";
import { createChatgptProvider } from "./chatgpt";
import { createClaudeCodeProvider } from "./claude-code";
import { createFakeProvider } from "./fake";
import type { LlmProvider } from "./types";

/** The provider for `settings.provider`: Claude Code CLI, Anthropic (the fake provider without an `apiKey`), ChatGPT through the desktop bridge, or the fake provider for demo. */
export function getProvider(settings: Settings): { llm: LlmProvider; name: Word["provider"] } {
  switch (settings.provider) {
    case "claude-code":
      return { llm: createClaudeCodeProvider({ model: settings.model }), name: "claude-code" };
    case "chatgpt":
      return { llm: createChatgptProvider({ model: settings.chatgptModel }), name: "chatgpt" };
    case "anthropic":
      if (settings.apiKey) {
        return {
          llm: createAnthropicProvider({ client: createAnthropicClient(settings.apiKey), model: settings.model }),
          name: "anthropic",
        };
      }
      return { llm: createFakeProvider(), name: "fake" };
    case "demo":
      return { llm: createFakeProvider(), name: "fake" };
  }
}
