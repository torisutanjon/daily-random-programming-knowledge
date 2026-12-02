/**
 * @jest-environment node
 */
import { ChatgptError, failureFor, isRetryable } from "./chatgpt-errors";

describe("failureFor", () => {
  it.each([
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
  ])("maps code %s to %s", (code, reason) => {
    expect(failureFor(code, 200)).toBe(reason);
  });

  it.each([
    [401, "chatgpt_login"],
    [403, "chatgpt_ineligible"],
    [429, "chatgpt_limit"],
    [400, "rejected"],
    [404, "rejected"],
  ])("maps no code with status %i to %s", (status, reason) => {
    expect(failureFor(undefined, status)).toBe(reason);
  });

  it("maps anything else to unavailable", () => {
    expect(failureFor("some_unknown_code", 500)).toBe("unavailable");
    expect(failureFor(undefined, 500)).toBe("unavailable");
  });
});

describe("isRetryable", () => {
  it("is true only for 503", () => {
    expect(isRetryable(503)).toBe(true);
    expect(isRetryable(429)).toBe(false);
    expect(isRetryable(500)).toBe(false);
    expect(isRetryable(401)).toBe(false);
  });
});

describe("ChatgptError", () => {
  it("carries the reason and the raw code", () => {
    const error = new ChatgptError("chatgpt_limit", { code: "subscription_sharing_usage_limit_exceeded" });
    expect(error).toBeInstanceOf(Error);
    expect(error.reason).toBe("chatgpt_limit");
    expect(error.code).toBe("subscription_sharing_usage_limit_exceeded");
    expect(error.name).toBe("ChatgptError");
  });

  it("leaves code undefined when none is given", () => {
    expect(new ChatgptError("busy").code).toBeUndefined();
  });
});
