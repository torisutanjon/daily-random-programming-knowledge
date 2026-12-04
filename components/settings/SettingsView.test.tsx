import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import SettingsView from "@/components/settings/SettingsView";
import { AREA_IDS, AREAS } from "@/lib/domain/areas";
import type { PublicSettings } from "@/lib/domain/settings";

const refresh = jest.fn();
const router = { refresh };
jest.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const initial: PublicSettings = {
  notifyTime: "09:00",
  level: "mid-senior",
  areas: [...AREA_IDS],
  customAreas: [],
  stackProfile: ["React", "Jest"],
  model: "claude-opus-5-5",
  launchAtLogin: true,
  provider: "anthropic",
  chatgptModel: null,
  hasApiKey: false,
};

const ok = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
});
const fail = (status: number, body: unknown) => ({
  ok: false,
  status,
  json: async () => body,
});

const fetchMock = (): jest.Mock => global.fetch as unknown as jest.Mock;

function puts(): unknown[] {
  return fetchMock().mock.calls.filter(
    ([url, init]) => url === "/api/settings" && init?.method === "PUT",
  );
}
function lastPut(): unknown {
  const calls = puts() as [string, { body: string }][];
  return JSON.parse(calls[calls.length - 1][1].body);
}

beforeEach(() => {
  refresh.mockClear();
  global.fetch = jest.fn();
});

describe("SettingsView", () => {
  it("notify time saves on change", async () => {
    fetchMock().mockResolvedValue(ok({ ...initial, notifyTime: "07:30" }));
    render(<SettingsView initial={initial} />);
    fireEvent.change(screen.getByLabelText("Notify time"), {
      target: { value: "07:30" },
    });
    fireEvent.blur(screen.getByLabelText("Notify time"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(lastPut()).toEqual({ notifyTime: "07:30" });
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("level saves", async () => {
    fetchMock().mockResolvedValue(ok({ ...initial, level: "senior" }));
    render(<SettingsView initial={initial} />);
    await userEvent.click(screen.getByRole("button", { name: "senior" }));
    expect(lastPut()).toEqual({ level: "senior" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "senior" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("toggling an area saves the new list", async () => {
    const areas = AREA_IDS.filter((id) => id !== "security");
    fetchMock().mockResolvedValue(ok({ ...initial, areas }));
    render(<SettingsView initial={initial} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Security" }));
    expect(lastPut()).toEqual({ areas });
    expect(await screen.findByText(/15 of 16/)).toBeInTheDocument();
    expect(AREAS).toHaveLength(16);
  });

  describe("custom areas", () => {
    const withCustom = (areas: string[]): PublicSettings => ({
      ...initial,
      customAreas: ["My area"],
      areas,
    });

    async function expectAdded(add: () => Promise<unknown>): Promise<void> {
      const areas = [...AREA_IDS, "My area"];
      fetchMock().mockResolvedValue(ok({ ...initial, customAreas: ["My area"], areas }));
      render(<SettingsView initial={initial} />);
      await userEvent.type(screen.getByRole("textbox", { name: "New area" }), "  My area  ");
      await add();
      expect(lastPut()).toEqual({ customAreas: ["My area"], areas });
      expect(await screen.findByRole("checkbox", { name: "My area" })).toBeChecked();
      expect(await screen.findByText(/17 of 17/)).toBeInTheDocument();
    }

    it("adds with Enter", async () => {
      await expectAdded(() => userEvent.keyboard("{Enter}"));
    });

    it("adds with the Add area button", async () => {
      await expectAdded(() => userEvent.click(screen.getByRole("button", { name: "Add area" })));
    });

    it.each([
      ["", "Type an area name."],
      ["Next.js", "That area already exists."],
      ["x".repeat(41), "Keep it under 40 characters."],
    ])("rejects %p without saving", async (name, message) => {
      render(<SettingsView initial={initial} />);
      const input = screen.getByRole("textbox", { name: "New area" });
      if (name) await userEvent.type(input, name);
      await userEvent.click(screen.getByRole("button", { name: "Add area" }));
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(puts()).toHaveLength(0);
    });

    it("removes a custom area and its enabled entry", async () => {
      fetchMock().mockResolvedValue(ok(initial));
      render(<SettingsView initial={withCustom([...AREA_IDS, "My area"])} />);
      await userEvent.click(screen.getByRole("button", { name: "Remove My area" }));
      expect(lastPut()).toEqual({ customAreas: [], areas: [...AREA_IDS] });
    });

    it("the last enabled custom area can't be unchecked or removed", () => {
      render(<SettingsView initial={withCustom(["My area"])} />);
      expect(screen.getByRole("checkbox", { name: "My area" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Remove My area" })).toBeDisabled();
      expect(screen.getByText("At least one area stays on.")).toBeInTheDocument();
    });

    it("saves toggles in built-ins-then-customs order", async () => {
      fetchMock().mockResolvedValue(ok(withCustom(["My area"])));
      const { unmount } = render(<SettingsView initial={withCustom(["security", "My area"])} />);
      await userEvent.click(screen.getByRole("checkbox", { name: "Security" }));
      expect(lastPut()).toEqual({ areas: ["My area"] });
      unmount();

      fetchMock().mockResolvedValue(ok(withCustom(["security", "My area"])));
      render(<SettingsView initial={withCustom(["security"])} />);
      await userEvent.click(screen.getByRole("checkbox", { name: "My area" }));
      expect(lastPut()).toEqual({ areas: ["security", "My area"] });
    });
  });

  it("the last area can't be unchecked", () => {
    render(<SettingsView initial={{ ...initial, areas: ["security"] }} />);
    const box = screen.getByRole("checkbox", { name: "Security" });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(screen.getByText("At least one area stays on.")).toBeInTheDocument();
  });

  it("stack tags add and remove", async () => {
    const added = { ...initial, stackProfile: ["React", "Jest", "Node.js"] };
    fetchMock().mockResolvedValueOnce(ok(added));
    render(<SettingsView initial={initial} />);
    const input = screen.getByPlaceholderText("Add… ⏎");

    await userEvent.type(input, "  Node.js  {Enter}");
    expect(lastPut()).toEqual({ stackProfile: ["React", "Jest", "Node.js"] });
    await screen.findByRole("button", { name: "Remove Node.js" });
    expect(puts()).toHaveLength(1);

    await userEvent.type(input, "react{Enter}");
    expect(puts()).toHaveLength(1);

    fetchMock().mockResolvedValueOnce(
      ok({ ...added, stackProfile: ["React", "Node.js"] }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Remove Jest" }));
    expect(lastPut()).toEqual({ stackProfile: ["React", "Node.js"] });
  });

  it("save key sends it once and clears the input", async () => {
    fetchMock().mockResolvedValue(ok({ ...initial, hasApiKey: true }));
    render(<SettingsView initial={initial} />);
    const input = screen.getByLabelText("API key");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.type(input, "sk-ant-test-123");
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(lastPut()).toEqual({ apiKey: "sk-ant-test-123" });
    await waitFor(() => expect(input).toHaveValue(""));
    expect(screen.getByText("A key is saved.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("sk-ant-test-123");
  });

  it("remove key", async () => {
    fetchMock().mockResolvedValue(ok({ ...initial, hasApiKey: false }));
    render(<SettingsView initial={{ ...initial, hasApiKey: true }} />);
    await userEvent.click(screen.getByRole("button", { name: "Remove key" }));
    expect(lastPut()).toEqual({ apiKey: null });
    expect(
      await screen.findByText("No key — the app runs in demo mode."),
    ).toBeInTheDocument();
  });

  it("test key ok", async () => {
    let resolve!: (v: unknown) => void;
    fetchMock().mockReturnValue(new Promise((r) => (resolve = r)));
    render(<SettingsView initial={initial} />);
    await userEvent.type(screen.getByLabelText("API key"), "sk-ant-abc");
    await userEvent.click(screen.getByRole("button", { name: "Test key" }));
    expect(fetchMock()).toHaveBeenCalledWith(
      "/api/settings/test-key",
      expect.objectContaining({ method: "POST" }),
    );
    const [, init] = fetchMock().mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ apiKey: "sk-ant-abc" });
    expect(screen.getByText(/Testing…/)).toBeInTheDocument();
    resolve(ok({ ok: true }));
    expect(await screen.findByText(/Key works/)).toBeInTheDocument();
  });

  it("test key invalid_key", async () => {
    fetchMock().mockResolvedValue(
      fail(502, { error: { code: "invalid_key", message: "x" } }),
    );
    render(<SettingsView initial={initial} />);
    await userEvent.type(screen.getByLabelText("API key"), "sk-ant-bad");
    await userEvent.click(screen.getByRole("button", { name: "Test key" }));
    expect(
      await screen.findByText("Key rejected. Check it was copied in full."),
    ).toBeInTheDocument();
  });

  it("test key with no typed key tests the saved one", async () => {
    fetchMock().mockResolvedValue(ok({ ok: true }));
    render(<SettingsView initial={{ ...initial, hasApiKey: true }} />);
    await userEvent.click(screen.getByRole("button", { name: "Test key" }));
    const [url, init] = fetchMock().mock.calls[0];
    expect(url).toBe("/api/settings/test-key");
    expect(init.method).toBe("POST");
    const body = init.body ? JSON.parse(init.body) : {};
    expect(body.apiKey).toBeUndefined();
  });

  it("model saves", async () => {
    fetchMock().mockResolvedValue(
      ok({ ...initial, model: "claude-sonnet-5-5" }),
    );
    render(<SettingsView initial={initial} />);
    const select = screen.getByLabelText("Model");
    const values = Array.from(
      select.querySelectorAll("option"),
      (o) => o.value,
    );
    expect(values).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-fable-5-1",
    ]);
    expect(values.some((v) => v.includes("haiku"))).toBe(false);
    await userEvent.selectOptions(select, "claude-sonnet-5-5");
    expect(lastPut()).toEqual({ model: "claude-sonnet-5-5" });
  });

  it("launch at login switch", async () => {
    fetchMock().mockResolvedValue(ok({ ...initial, launchAtLogin: false }));
    render(<SettingsView initial={initial} />);
    const sw = screen.getByRole("switch", { name: "Launch at login" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    await userEvent.click(sw);
    expect(lastPut()).toEqual({ launchAtLogin: false });
  });

  it("a failed save reverts and says so", async () => {
    fetchMock().mockResolvedValue(
      fail(500, { error: { code: "internal", message: "x" } }),
    );
    render(<SettingsView initial={initial} />);
    await userEvent.click(screen.getByRole("button", { name: "senior" }));
    expect(
      await screen.findByText("Couldn't save — your change was undone."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "mid-senior" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("two quick toggles both persist in order", async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    fetchMock().mockImplementation(
      () => new Promise((r) => resolvers.push(r)),
    );
    render(<SettingsView initial={initial} />);
    const afterFirst = AREA_IDS.filter((id) => id !== "security");
    const afterSecond = afterFirst.filter((id) => id !== "nextjs");
    await userEvent.click(screen.getByRole("checkbox", { name: "Security" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Next.js" }));
    expect(puts()).toHaveLength(1); // second PUT waits for the first
    resolvers[0](ok({ ...initial, areas: afterFirst }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    resolvers[1](ok({ ...initial, areas: afterSecond }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    const bodies = (puts() as [string, { body: string }][]).map(([, i]) =>
      JSON.parse(i.body),
    );
    expect(bodies).toEqual([{ areas: afterFirst }, { areas: afterSecond }]);
  });

  it("a saved model outside the list is shown", () => {
    render(<SettingsView initial={{ ...initial, model: "claude-opus-4-8" }} />);
    const select = screen.getByLabelText("Model") as HTMLSelectElement;
    expect(select.value).toBe("claude-opus-4-8");
    expect(
      Array.from(select.options, (o) => o.value),
    ).toContain("claude-opus-4-8");
  });

  it("a failed key save keeps the typed key", async () => {
    fetchMock().mockResolvedValue(
      fail(500, { error: { code: "internal", message: "x" } }),
    );
    render(<SettingsView initial={initial} />);
    const input = screen.getByLabelText("API key");
    await userEvent.type(input, "sk-ant-test-123");
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(
      await screen.findByText("Couldn't save — your change was undone."),
    ).toBeInTheDocument();
    expect(input).toHaveValue("sk-ant-test-123");
  });

  it("removing the key clears a stale test result", async () => {
    fetchMock()
      .mockResolvedValueOnce(
        fail(502, { error: { code: "invalid_key", message: "x" } }),
      )
      .mockResolvedValueOnce(ok({ ...initial, hasApiKey: false }));
    render(<SettingsView initial={{ ...initial, hasApiKey: true }} />);
    await userEvent.click(screen.getByRole("button", { name: "Test key" }));
    await screen.findByText("Key rejected. Check it was copied in full.");
    await userEvent.click(screen.getByRole("button", { name: "Remove key" }));
    await screen.findByText("No key — the app runs in demo mode.");
    expect(
      screen.queryByText("Key rejected. Check it was copied in full."),
    ).not.toBeInTheDocument();
  });

  it("a response doesn't overwrite edits still queued", async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    fetchMock().mockImplementation(
      () => new Promise((r) => resolvers.push(r)),
    );
    render(<SettingsView initial={initial} />);
    const a1 = AREA_IDS.filter((id) => id !== "security");
    const a2 = a1.filter((id) => id !== "nextjs");
    await userEvent.click(screen.getByRole("checkbox", { name: "Security" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Next.js" }));
    resolvers[0](ok({ ...initial, areas: a1 }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(screen.getByRole("checkbox", { name: "Next.js" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Observability" }));
    resolvers[1](ok({ ...initial, areas: a2 }));
    await waitFor(() => expect(puts()).toHaveLength(3));
    expect(lastPut()).toEqual({
      areas: a2.filter((id) => id !== "observability"),
    });
  });

  it("a failed save drops the saves queued behind it", async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    fetchMock().mockImplementation(
      () => new Promise((r) => resolvers.push(r)),
    );
    render(<SettingsView initial={initial} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Security" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Next.js" }));
    resolvers[0](fail(500, { error: { code: "internal", message: "x" } }));
    expect(
      await screen.findByText("Couldn't save — your change was undone."),
    ).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 0));
    expect(puts()).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: "Security" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Next.js" })).toBeChecked();
  });

  it("notify time doesn't save until blur", async () => {
    render(<SettingsView initial={initial} />);
    fireEvent.change(screen.getByLabelText("Notify time"), {
      target: { value: "07:30" },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(puts()).toHaveLength(0);
  });

  it("changing the key input clears a stale test result", async () => {
    fetchMock().mockResolvedValue(
      fail(502, { error: { code: "invalid_key", message: "x" } }),
    );
    render(<SettingsView initial={initial} />);
    const input = screen.getByLabelText("API key");
    await userEvent.type(input, "sk-ant-bad");
    await userEvent.click(screen.getByRole("button", { name: "Test key" }));
    await screen.findByText("Key rejected. Check it was copied in full.");
    await userEvent.type(input, "x");
    expect(
      screen.queryByText("Key rejected. Check it was copied in full."),
    ).not.toBeInTheDocument();
  });

  it("an invalid notify time reverts on blur", async () => {
    render(<SettingsView initial={initial} />);
    const input = screen.getByLabelText("Notify time");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    await new Promise((r) => setTimeout(r, 0));
    expect(input).toHaveValue("09:00");
    expect(puts()).toHaveLength(0);
  });

  describe("provider selector", () => {
    const labels = ["Demo", "Anthropic API key", "Claude Code", "ChatGPT Subscription"];

    it("renders four buttons and saves the chosen provider", async () => {
      fetchMock().mockImplementation(async (url: string) =>
        url === "/api/chatgpt" ? ok({ state: "signed_out" }) : ok({ ...initial, provider: "chatgpt" }),
      );
      render(<SettingsView initial={initial} />);
      const group = screen.getByRole("group", { name: "Provider" });
      expect(group.querySelectorAll("button")).toHaveLength(4);
      for (const l of labels) expect(screen.getByRole("button", { name: l })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "ChatGPT Subscription" }));
      expect(lastPut()).toEqual({ provider: "chatgpt" });
    });

    it.each([
      ["demo", false, false, false],
      ["anthropic", true, true, false],
      ["claude-code", false, true, false],
      ["chatgpt", false, false, true],
    ] as const)("%s panel", async (provider, key, model, chatgpt) => {
      fetchMock().mockResolvedValue(ok({ state: "signed_out" }));
      render(<SettingsView initial={{ ...initial, provider }} />);
      expect(!!screen.queryByLabelText("API key")).toBe(key);
      expect(!!screen.queryByLabelText("Model")).toBe(model);
      const button = screen.queryByRole("button", { name: "Continue with ChatGPT" });
      if (chatgpt) expect(await screen.findByRole("button", { name: "Continue with ChatGPT" })).toBeInTheDocument();
      else expect(button).toBeNull();
    });

    it("demo and claude-code show their help lines", () => {
      const { unmount } = render(<SettingsView initial={{ ...initial, provider: "demo" }} />);
      expect(screen.getByText("Sample words, no AI.")).toBeInTheDocument();
      unmount();
      render(<SettingsView initial={{ ...initial, provider: "claude-code" }} />);
      expect(screen.getByText("Uses your local Claude Code login.")).toBeInTheDocument();
    });
  });

  describe("Sign in with Claude", () => {
    const claude = { ...initial, provider: "claude-code" } as const;
    const SIGN_IN = "/api/claude-code/sign-in";
    const signInCalls = (): unknown[] => fetchMock().mock.calls.filter(([url]) => url === SIGN_IN);

    it("renders for claude-code and works from the keyboard", async () => {
      fetchMock().mockResolvedValue(ok({}));
      const user = userEvent.setup();
      render(<SettingsView initial={claude} />);
      const button = screen.getByRole("button", { name: "Sign in with Claude" });
      button.focus();
      expect(button).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(fetchMock()).toHaveBeenCalledWith(SIGN_IN, expect.objectContaining({ method: "POST" }));
    });

    it.each(["demo", "anthropic", "chatgpt"] as const)("is not rendered for %s", (provider) => {
      fetchMock().mockResolvedValue(ok({ state: "signed_out" }));
      render(<SettingsView initial={{ ...initial, provider }} />);
      expect(screen.queryByRole("button", { name: "Sign in with Claude" })).toBeNull();
    });

    it("shows success on 200", async () => {
      fetchMock().mockResolvedValue(ok({}));
      render(<SettingsView initial={claude} />);
      await userEvent.click(screen.getByRole("button", { name: "Sign in with Claude" }));
      expect(await screen.findByText(/Signed in to Claude/)).toBeInTheDocument();
    });

    it("shows the missing-CLI message and allows retry", async () => {
      const message = "Claude Code isn't installed — install it, then try again.";
      fetchMock().mockResolvedValue(fail(503, { error: { code: "claude_code_missing", message } }));
      render(<SettingsView initial={claude} />);
      const button = screen.getByRole("button", { name: "Sign in with Claude" });
      await userEvent.click(button);
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByText(/Signed in to Claude/)).toBeNull();
      expect(button).toBeEnabled();
      await userEvent.click(button);
      await screen.findByText(message);
      expect(signInCalls()).toHaveLength(2);
    });

    it("shows the login-failed message on 502", async () => {
      const message = "Sign-in didn't finish — try again.";
      fetchMock().mockResolvedValue(fail(502, { error: { code: "claude_code_login_failed", message } }));
      render(<SettingsView initial={claude} />);
      await userEvent.click(screen.getByRole("button", { name: "Sign in with Claude" }));
      expect(await screen.findByText(message)).toBeInTheDocument();
    });
  });
});
