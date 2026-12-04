export type ProviderFailure = "auth" | "unavailable" | "rejected" | "refused" | "cli_missing" | "cli_auth"
  | "chatgpt_login"
  | "chatgpt_ineligible"
  | "chatgpt_limit"
  | "chatgpt_model"
  | "chatgpt_desktop_only";

export class ProviderError extends Error {
  readonly reason: ProviderFailure;

  constructor(reason: ProviderFailure, options?: { cause?: unknown }) {
    super(PROVIDER_ERRORS[reason].message, options);
    this.name = "ProviderError";
    this.reason = reason;
  }
}

/** HTTP code + user-facing message per failure; every route returns 502 { error: { code, message } }. */
export const PROVIDER_ERRORS: Record<ProviderFailure, { code: string; message: string }> = {
  auth: { code: "invalid_key", message: "Your API key was rejected — check it in Settings." },
  unavailable: { code: "provider_unavailable", message: "Claude is unavailable right now — try again." },
  rejected: { code: "provider_rejected", message: "Claude rejected the request — check the model in Settings." },
  refused: { code: "refused", message: "Claude declined this request — try again." },
  cli_missing: {
    code: "claude_code_missing",
    message: "Claude Code isn't installed — install it, then run `claude` once to log in.",
  },
  cli_auth: {
    code: "claude_code_login",
    message: "Claude Code isn't logged in — run `claude` in a terminal and log in.",
  },
  chatgpt_login: { code: "chatgpt_login", message: "Connect ChatGPT in Settings." },
  chatgpt_ineligible: {
    code: "chatgpt_not_eligible",
    message: "This ChatGPT account can't use its plan in apps — Plus or Pro is required.",
  },
  chatgpt_limit: {
    code: "chatgpt_usage_limit",
    message: "ChatGPT usage limit reached — review your plan at chatgpt.com/settings/usage.",
  },
  chatgpt_model: { code: "chatgpt_model", message: "That model is no longer available — pick another in Settings." },
  chatgpt_desktop_only: { code: "chatgpt_desktop_only", message: "ChatGPT sign-in works only in the desktop app." },
};
