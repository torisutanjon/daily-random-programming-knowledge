export type ChatgptFailure =
  | "chatgpt_login" | "chatgpt_ineligible" | "chatgpt_limit" | "chatgpt_model"
  | "unavailable" | "rejected" | "storage_unavailable" | "cancelled" | "busy";

export class ChatgptError extends Error {
  readonly reason: ChatgptFailure;
  readonly code: string | undefined; // raw OpenAI error.code, never a token

  constructor(reason: ChatgptFailure, options?: { code?: string; cause?: unknown }) {
    super(`ChatGPT: ${reason}${options?.code ? ` (${options.code})` : ""}`, { cause: options?.cause });
    this.name = "ChatgptError";
    this.reason = reason;
    this.code = options?.code;
  }
}

const CODE_FAILURES = new Map<string, ChatgptFailure>([
  ["subscription_sharing_user_not_eligible", "chatgpt_ineligible"],
  ["subscription_sharing_usage_limit_exceeded", "chatgpt_limit"],
  ["subscription_sharing_invalid_user", "chatgpt_login"],
  ["chatpass_v2_scope_not_authorized", "chatgpt_login"],
  ["chatpass_v2_invalid_authorization_context", "chatgpt_login"],
  ["subscription_sharing_unsupported_capability", "rejected"],
  ["subscription_sharing_route_not_supported", "rejected"],
  ["model_not_found", "chatgpt_model"],
  ["subscription_sharing_usage_unavailable", "unavailable"],
  ["subscription_sharing_user_unavailable", "unavailable"],
]);

/** OpenAI error.code + HTTP status → failure. */
export function failureFor(code: string | undefined, status: number): ChatgptFailure {
  const known = code && CODE_FAILURES.get(code);
  if (known) return known;
  if (status === 401) return "chatgpt_login";
  if (status === 403) return "chatgpt_ineligible";
  if (status === 429) return "chatgpt_limit";
  if (status === 400 || status === 404) return "rejected";
  return "unavailable";
}

/** True only for HTTP 503 (incl. subscription_sharing_usage_unavailable / _user_unavailable). */
export function isRetryable(status: number): boolean {
  return status === 503;
}
