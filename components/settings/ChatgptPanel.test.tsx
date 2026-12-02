import { act, fireEvent, render, screen } from "@testing-library/react";
import ChatgptPanel from "./ChatgptPanel";

type Reply = { status?: number; body?: unknown } | Error;
let routes: Record<string, Reply[] | Reply>;
let calls: string[];

const json = (r: { status?: number; body?: unknown }) => ({
  ok: (r.status ?? 200) < 400,
  status: r.status ?? 200,
  json: async () => r.body ?? {},
});

function install(): void {
  global.fetch = jest.fn(async (url: string, init?: { method?: string }) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push(key);
    const entry = routes[key];
    const reply = Array.isArray(entry) ? (entry.length > 1 ? entry.shift() : entry[0]) : entry;
    if (!reply) throw new Error(`unexpected ${key}`);
    if (reply instanceof Error) throw reply;
    return json(reply);
  }) as unknown as typeof fetch;
}

const flush = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const status = (body: unknown): Reply => ({ body });
const connected = {
  state: "connected",
  email: "a@b.c",
  models: [
    { slug: "m1", displayName: "Model One" },
    { slug: "m2", displayName: "Model Two" },
  ],
};
const onModel = jest.fn();

async function mount(model: string | null = null): Promise<ReturnType<typeof render>> {
  const view = render(<ChatgptPanel model={model} onModel={onModel} />);
  await flush();
  return view;
}
const click = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await flush();
};

beforeEach(() => {
  jest.useFakeTimers();
  calls = [];
  routes = {};
  onModel.mockClear();
});
afterEach(() => jest.useRealTimers());

describe("ChatgptPanel", () => {
  it("signed out shows the button and eligibility text; sign-in → waiting → polls → connected", async () => {
    routes = {
      "GET /api/chatgpt": [status({ state: "signed_out" }), status(connected)],
      "POST /api/chatgpt/sign-in": { status: 202 },
    };
    install();
    await mount();
    expect(screen.getByText(/eligible ChatGPT Plus or Pro plan/)).toBeInTheDocument();
    await click("Continue with ChatGPT");
    expect(calls).toContain("POST /api/chatgpt/sign-in");
    expect(screen.getByText("Finish signing in in your browser…")).toBeInTheDocument();
    await flush(1500);
    expect(calls.filter((c) => c === "GET /api/chatgpt")).toHaveLength(2);
    expect(screen.getByText("a@b.c")).toBeInTheDocument();
    expect(screen.getByText("Using ChatGPT plan")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage usage" })).toHaveAttribute("href", "https://chatgpt.com/settings/usage");
    const select = screen.getByLabelText("ChatGPT model") as HTMLSelectElement;
    expect(select.value).toBe("m1");
    expect(screen.getByRole("option", { name: "Model Two" })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "m2" } });
    expect(onModel).toHaveBeenCalledWith("m2");
  });

  it("cancel posts cancel", async () => {
    routes = { "GET /api/chatgpt": status({ state: "waiting" }), "POST /api/chatgpt/cancel": {} };
    install();
    await mount();
    await click("Cancel");
    expect(calls).toContain("POST /api/chatgpt/cancel");
  });

  it("disconnect signs out and shows the signed-out UI", async () => {
    routes = {
      "GET /api/chatgpt": [status(connected), status({ state: "signed_out" })],
      "POST /api/chatgpt/sign-out": { body: { revokeConfirmed: true } },
    };
    install();
    await mount();
    await click("Disconnect");
    expect(screen.getByRole("button", { name: "Continue with ChatGPT" })).toBeInTheDocument();
    expect(screen.queryByText(/didn't confirm the revoke/)).toBeNull();
  });

  it("warns when the revoke was not confirmed", async () => {
    routes = {
      "GET /api/chatgpt": [status(connected), status({ state: "signed_out" })],
      "POST /api/chatgpt/sign-out": { body: { revokeConfirmed: false } },
    };
    install();
    await mount();
    await click("Disconnect");
    expect(
      screen.getByText("Signed out on this computer. OpenAI didn't confirm the revoke — you can remove drpk in your ChatGPT settings."),
    ).toBeInTheDocument();
  });

  it.each([
    ["reauth", { state: "reauth" }, "Your ChatGPT session expired — sign in again."],
    ["cancelled", { state: "error", reason: "cancelled" }, "Sign-in was cancelled."],
    ["ineligible", { state: "error", reason: "chatgpt_ineligible" }, "This ChatGPT account can't use its plan in apps — Plus or Pro is required."],
    ["limit", { state: "error", reason: "chatgpt_limit" }, "Review your plan or this app's limit in ChatGPT settings."],
    ["login", { state: "error", reason: "chatgpt_login" }, "Sign in again to keep using ChatGPT."],
    ["storage", { state: "error", reason: "storage_unavailable" }, "Secure storage isn't available on this computer, so drpk can't keep you signed in."],
    ["other", { state: "error", reason: "weird" }, "Couldn't sign in — try again."],
    ["unavailable", { state: "unavailable", reason: "x" }, "Couldn't sign in — try again."],
  ])("shows the %s line with the sign-in button", async (_n, body, text) => {
    routes = { "GET /api/chatgpt": status(body) };
    install();
    await mount();
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("button", { name: "Continue with ChatGPT" })).toBeInTheDocument();
  });

  it("the limit line has a heading", async () => {
    routes = { "GET /api/chatgpt": status({ state: "error", reason: "chatgpt_limit" }) };
    install();
    await mount();
    expect(screen.getByText("Usage limit reached")).toBeInTheDocument();
  });

  it("desktop_only hides the sign-in button", async () => {
    routes = { "GET /api/chatgpt": status({ state: "unavailable", reason: "desktop_only" }) };
    install();
    await mount();
    expect(screen.getByText("ChatGPT sign-in works only in the desktop app.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue with ChatGPT" })).toBeNull();
  });

  it("a failed status fetch shows the offline line", async () => {
    routes = { "GET /api/chatgpt": new Error("offline") };
    install();
    await mount();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't reach drpk — try again.");
  });

  it("sign-in 503 storage_unavailable shows the storage line", async () => {
    routes = {
      "GET /api/chatgpt": status({ state: "signed_out" }),
      "POST /api/chatgpt/sign-in": { status: 503, body: { error: { code: "storage_unavailable" } } },
    };
    install();
    await mount();
    await click("Continue with ChatGPT");
    expect(screen.getByRole("alert")).toHaveTextContent("Secure storage isn't available");
  });

  it("sign-in 409 is treated as waiting", async () => {
    routes = { "GET /api/chatgpt": status({ state: "signed_out" }), "POST /api/chatgpt/sign-in": { status: 409, body: {} } };
    install();
    await mount();
    await click("Continue with ChatGPT");
    expect(screen.getByText("Finish signing in in your browser…")).toBeInTheDocument();
  });

  it("test connection succeeds", async () => {
    routes = { "GET /api/chatgpt": status(connected), "POST /api/chatgpt/test": { body: { ok: true } } };
    install();
    await mount();
    await click("Test connection");
    expect(screen.getByText(/✓ Connected — checked in/)).toBeInTheDocument();
  });

  it("test connection shows the error message", async () => {
    routes = {
      "GET /api/chatgpt": status(connected),
      "POST /api/chatgpt/test": { status: 502, body: { error: { code: "chatgpt_usage_limit", message: "M" } } },
    };
    install();
    await mount();
    await click("Test connection");
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("loads the catalog once when connected with no models", async () => {
    routes = {
      "GET /api/chatgpt": status({ state: "connected", email: null, models: [] }),
      "POST /api/chatgpt/models": { body: { models: [{ slug: "m1", displayName: "Model One" }] } },
    };
    install();
    await mount();
    await flush();
    expect(screen.getByRole("option", { name: "Model One" })).toBeInTheDocument();
    await flush(5000);
    expect(calls.filter((c) => c === "POST /api/chatgpt/models")).toHaveLength(1);
  });

  it("a failed catalog load shows a message and Retry succeeds", async () => {
    routes = {
      "GET /api/chatgpt": status({ state: "connected", email: null, models: [] }),
      "POST /api/chatgpt/models": [
        { status: 502, body: { error: { code: "timeout" } } },
        { body: { models: [{ slug: "m1", displayName: "Model One" }] } },
      ],
    };
    install();
    await mount();
    await flush();
    expect(screen.getByText("Couldn't load ChatGPT models.")).toBeInTheDocument();
    await click("Retry");
    expect(screen.getByRole("option", { name: "Model One" })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load ChatGPT models.")).toBeNull();
  });

  it("stops polling on unmount", async () => {
    routes = { "GET /api/chatgpt": status({ state: "waiting" }) };
    install();
    const view = await mount();
    await flush(1500);
    const before = calls.length;
    view.unmount();
    await flush(5000);
    expect(calls).toHaveLength(before);
  });
});
