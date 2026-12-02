import { AREA_IDS } from "./areas";
import type { Level } from "./types";

export const PROVIDERS = ["demo", "anthropic", "claude-code", "chatgpt"] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export interface Settings {
  notifyTime: string; // "HH:mm"
  level: Level;
  areas: string[]; // enabled: built-in ids + custom names
  customAreas: string[];
  stackProfile: string[];
  apiKey: string | null; // null → demo mode (FakeProvider)
  model: string;
  launchAtLogin: boolean;
  provider: ProviderId;
  chatgptModel: string | null; // null → first model in the account's catalog
}

export type PublicSettings = Omit<Settings, "apiKey"> & { hasApiKey: boolean };

/** A fresh copy each call, so callers can't mutate shared defaults. */
export function defaultSettings(): Settings {
  return {
    notifyTime: "09:00",
    level: "mid-senior",
    areas: [...AREA_IDS],
    customAreas: [],
    stackProfile: [
      "TypeScript/JavaScript",
      "React",
      "Next.js",
      "Node.js",
      "PostgreSQL",
      "GraphQL",
      "Supabase",
      "MongoDB",
      "Jest",
      "Tailwind",
      "Vercel",
      "Git",
    ],
    apiKey: null,
    model: "claude-opus-5-5",
    launchAtLogin: true,
    provider: "demo",
    chatgptModel: null,
  };
}

/** Allowlist copy: the API key never leaves the server. */
export function toPublicSettings(settings: Settings): PublicSettings {
  const { notifyTime, level, areas, customAreas, stackProfile, model, launchAtLogin, provider, chatgptModel, apiKey } = settings;
  return {
    notifyTime,
    level,
    areas: [...areas],
    customAreas: [...customAreas],
    stackProfile: [...stackProfile],
    model,
    launchAtLogin,
    provider,
    chatgptModel,
    hasApiKey: apiKey !== null,
  };
}

/** Stored JSON → Settings. Fills defaults; derives provider for files from before DRPK-026; drops useClaudeCode. */
export function migrateSettings(stored: Record<string, unknown>): Settings {
  const { useClaudeCode, ...rest } = stored;
  const merged = { ...defaultSettings(), ...rest } as Settings;
  if (!(PROVIDERS as readonly unknown[]).includes(rest.provider)) {
    merged.provider =
      useClaudeCode === true ? "claude-code" : typeof rest.apiKey === "string" && rest.apiKey ? "anthropic" : "demo";
  }
  if (typeof merged.chatgptModel !== "string") merged.chatgptModel = null;
  return merged;
}
