/** @jest-environment node */
import { defaultSettings } from "@/lib/domain/settings";
import { getProvider } from "./provider";

describe("getProvider", () => {
  it("demo → fake", () => {
    expect(getProvider({ ...defaultSettings(), provider: "demo", apiKey: "k" }).name).toBe("fake");
  });

  it("anthropic with a key → anthropic", () => {
    expect(getProvider({ ...defaultSettings(), provider: "anthropic", apiKey: "k" }).name).toBe("anthropic");
  });

  it("anthropic without a key → fake", () => {
    expect(getProvider({ ...defaultSettings(), provider: "anthropic", apiKey: null }).name).toBe("fake");
  });

  it("claude-code → claude-code", () => {
    expect(getProvider({ ...defaultSettings(), provider: "claude-code" }).name).toBe("claude-code");
  });

  it("chatgpt → chatgpt, even with an apiKey", () => {
    expect(getProvider({ ...defaultSettings(), provider: "chatgpt", apiKey: "k" }).name).toBe("chatgpt");
  });
});
