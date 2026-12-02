/** @jest-environment node */
import { defaultSettings, migrateSettings, toPublicSettings } from "./settings";

describe("toPublicSettings", () => {
  it("excludes apiKey and sets hasApiKey false with default settings", () => {
    const publicSettings = toPublicSettings(defaultSettings());
    expect("apiKey" in publicSettings).toBe(false);
    expect(publicSettings.hasApiKey).toBe(false);
  });

  it("sets hasApiKey true when apiKey is present", () => {
    const settings = { ...defaultSettings(), apiKey: "k" };
    const publicSettings = toPublicSettings(settings);
    expect(publicSettings.hasApiKey).toBe(true);
    expect("apiKey" in publicSettings).toBe(false);
  });

  it("copies areas as a new array so mutations don't affect input", () => {
    const settings = defaultSettings();
    const publicSettings = toPublicSettings(settings);
    // The returned areas is a different array instance
    expect(publicSettings.areas).not.toBe(settings.areas);
    expect(publicSettings.areas).toEqual(settings.areas);
  });

  it("copies stackProfile as a new array so mutations don't affect input", () => {
    const settings = defaultSettings();
    const publicSettings = toPublicSettings(settings);
    const original = [...settings.stackProfile];
    publicSettings.stackProfile.push("test");
    expect(settings.stackProfile).toEqual(original);
  });
});

describe("provider settings", () => {
  it("defaults to demo with no chatgptModel", () => {
    expect(defaultSettings().provider).toBe("demo");
    expect(defaultSettings().chatgptModel).toBeNull();
  });

  it("toPublicSettings exposes provider and chatgptModel, not apiKey", () => {
    const pub = toPublicSettings({ ...defaultSettings(), provider: "chatgpt", chatgptModel: "m", apiKey: "k" });
    expect(pub.provider).toBe("chatgpt");
    expect(pub.chatgptModel).toBe("m");
    expect("apiKey" in pub).toBe(false);
  });
});

describe("migrateSettings", () => {
  it("useClaudeCode true → claude-code, even with an apiKey", () => {
    expect(migrateSettings({ useClaudeCode: true, apiKey: "k" }).provider).toBe("claude-code");
  });
  it("apiKey only → anthropic", () => {
    expect(migrateSettings({ apiKey: "k" }).provider).toBe("anthropic");
  });
  it("neither → demo", () => {
    expect(migrateSettings({}).provider).toBe("demo");
  });
  it("a stored provider wins over useClaudeCode", () => {
    expect(migrateSettings({ provider: "chatgpt", useClaudeCode: true }).provider).toBe("chatgpt");
  });
  it("an unknown provider is derived", () => {
    expect(migrateSettings({ provider: "x", apiKey: "k" }).provider).toBe("anthropic");
  });
  it("drops useClaudeCode", () => {
    expect("useClaudeCode" in migrateSettings({ useClaudeCode: true })).toBe(false);
  });
  it("missing or non-string chatgptModel → null", () => {
    expect(migrateSettings({}).chatgptModel).toBeNull();
    expect(migrateSettings({ chatgptModel: 5 }).chatgptModel).toBeNull();
    expect(migrateSettings({ chatgptModel: "m" }).chatgptModel).toBe("m");
  });
});
