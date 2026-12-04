import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PublicWord } from "@/lib/domain/sanitize";
import TodayView from "@/components/word/TodayView";

const refresh = jest.fn();
const router = { refresh }; // stable identity, like the real Next router
jest.mock("next/navigation", () => ({ useRouter: () => router }));

const word: PublicWord = {
  id: "2026-10-08",
  dayKey: "2026-10-08",
  term: "Circuit breaker",
  subtitle: "Fail fast",
  area: "system-design",
  level: "mid-senior",
  provider: "fake",
  createdAt: "2026-10-08T12:00:00.000Z",
  topics: [
    {
      id: "t1",
      title: "Three states",
      questions: [{ id: "q1", prompt: "P1", status: "unanswered", revealedAt: null, attempts: [] }],
    },
  ],
};

function jsonResponse(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body };
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function renderWithSlot(ui: React.ReactElement): ReturnType<typeof render> {
  return render(
    <>
      <nav aria-label="Sidebar">
        <div id="nav-actions" />
      </nav>
      <main>{ui}</main>
    </>,
  );
}

beforeEach(() => {
  refresh.mockClear();
  global.fetch = jest.fn() as jest.Mock;
});

describe("TodayView", () => {
  it("shows the generating state while pending", () => {
    (global.fetch as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
    const { container } = render(<TodayView dayKey="2026-10-07" demo={false} />);
    expect(screen.getByText("Creating today's word")).toBeInTheDocument();
    expect(screen.getByText("Wed 7 Oct 2026")).toBeInTheDocument();
    const lines = container.querySelectorAll("[data-skeleton]");
    expect(Array.from(lines, (l) => l.className.match(/w-\[\d+%\]/)?.[0])).toEqual([
      "w-[62%]", "w-[48%]", "w-[70%]", "w-[54%]",
    ]);
    lines.forEach((l) => expect(l).not.toHaveAttribute("style"));
  });

  it("shows the word on success", async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse(200, word));
    render(<TodayView dayKey="2026-10-08" demo={false} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Circuit breaker" })).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/today");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the error card and Retry refetches", async () => {
    const user = userEvent.setup();
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        jsonResponse(502, errorBody("provider_unavailable", "Claude is unavailable right now — try again.")),
      )
      .mockResolvedValueOnce(jsonResponse(200, word));
    render(<TodayView dayKey="2026-10-08" demo={false} />);

    expect(await screen.findByText("Couldn't create today's word")).toBeInTheDocument();
    expect(screen.getByText("Claude is unavailable right now — try again.")).toBeInTheDocument();
    expect(screen.getByText("provider_unavailable")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Open Settings" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Circuit breaker" })).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("offers Open Settings for invalid_key", async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse(502, errorBody("invalid_key", "Bad key.")));
    render(<TodayView dayKey="2026-10-08" demo={false} />);
    expect(await screen.findByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
  });

  it("reports a network failure", async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new TypeError("offline"));
    render(<TodayView dayKey="2026-10-08" demo={false} />);
    expect(await screen.findByText("Couldn't reach drpk — try again.")).toBeInTheDocument();
    expect(screen.getByText("network")).toBeInTheDocument();
  });

  it("shows the demo note only in demo mode", async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse(200, word));
    const { unmount } = render(<TodayView dayKey="2026-10-08" demo />);
    expect(await screen.findByText("Demo mode")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add an API key" })).toHaveAttribute("href", "/settings");
    unmount();

    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse(200, word));
    render(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText("Demo mode")).not.toBeInTheDocument();
  });

  it("offers Open Settings for provider_rejected", async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      jsonResponse(
        502,
        errorBody("provider_rejected", "Claude rejected the request — check the model in Settings."),
      ),
    );
    render(<TodayView dayKey="2026-10-08" demo={false} />);
    expect(
      await screen.findByText("Claude rejected the request — check the model in Settings."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  describe("visibility", () => {
    let visibility = "visible";
    const setVisibility = (v: string): void => {
      visibility = v;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    const todayCalls = (): number =>
      (global.fetch as jest.Mock).mock.calls.filter(([u]) => u === "/api/today").length;

    beforeEach(() => {
      visibility = "visible";
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
      (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(200, word));
    });
    afterEach(() => {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    });

    it("visible at mount fetches once", async () => {
      render(<TodayView dayKey="2026-10-08" demo={false} />);
      await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
      setVisibility("visible");
      expect(todayCalls()).toBe(1);
    });

    it("hidden at mount does not fetch until visible, then fetches once", async () => {
      visibility = "hidden";
      render(<TodayView dayKey="2026-10-08" demo={false} />);
      setVisibility("hidden");
      expect(todayCalls()).toBe(0);
      setVisibility("visible");
      setVisibility("visible");
      await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
      expect(todayCalls()).toBe(1);
    });

    it("unmounting while hidden never fetches", () => {
      visibility = "hidden";
      const { unmount } = render(<TodayView dayKey="2026-10-08" demo={false} />);
      unmount();
      setVisibility("visible");
      expect(todayCalls()).toBe(0);
    });
  });
});

describe("TodayView — Generate new word", () => {
  const extra: PublicWord = { ...word, id: "2026-10-08-2", term: "Bulkhead" };
  const posts = (): unknown[][] =>
    (global.fetch as jest.Mock).mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST");

  beforeEach(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  function mockApi(postResponse: () => Promise<unknown>): void {
    (global.fetch as jest.Mock).mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST" ? postResponse() : Promise.resolve(jsonResponse(200, word)),
    );
  }

  it("AC6: shows the error, adds nothing, and Retry adds exactly one word", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    mockApi(() =>
      Promise.resolve(
        attempt++ === 0 ? jsonResponse(502, errorBody("provider_unavailable", "X")) : jsonResponse(201, extra),
      ),
    );
    renderWithSlot(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
    await user.click(screen.getByRole("button", { name: "Generate new word" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("X");
    expect(alert).toHaveTextContent("provider_unavailable");
    expect(screen.getByRole("heading", { level: 1, name: "Circuit breaker" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Bulkhead" })).toBeInTheDocument();
    expect(posts()).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("disables the button while the POST is pending", async () => {
    const user = userEvent.setup();
    mockApi(() => new Promise(() => {}));
    renderWithSlot(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
    await user.click(screen.getByRole("button", { name: "Generate new word" }));
    expect(await screen.findByRole("button", { name: "Generating…" })).toBeDisabled();
    expect(posts()).toHaveLength(1);
  });

  it("DRPK-035 AC1: the generate button renders in the sidebar slot, not the main pane", async () => {
    const next: PublicWord = { ...word, id: "2026-10-08-1", term: "Bulkhead" };
    (global.fetch as jest.Mock).mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === "POST" ? jsonResponse(201, next) : jsonResponse(200, word)),
    );
    renderWithSlot(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
    expect(
      within(screen.getByRole("navigation", { name: "Sidebar" })).getByRole("button", { name: "Generate new word" }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("main")).queryByRole("button", { name: "Generate new word" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Generate new word" })).toHaveLength(1);
  });

  it("DRPK-035 AC3: a failed generate scrolls the error into view", async () => {
    const user = userEvent.setup();
    mockApi(() => Promise.resolve(jsonResponse(502, errorBody("provider_unavailable", "X"))));
    renderWithSlot(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
    await user.click(screen.getByRole("button", { name: "Generate new word" }));
    const alert = await screen.findByRole("alert");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect((Element.prototype.scrollIntoView as jest.Mock).mock.contexts).toContain(alert);
  });

  it("DRPK-035 AC3: the error alert stays in the main pane", async () => {
    const user = userEvent.setup();
    mockApi(() => Promise.resolve(jsonResponse(502, errorBody("provider_unavailable", "X"))));
    renderWithSlot(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
    await user.click(screen.getByRole("button", { name: "Generate new word" }));
    expect(await within(screen.getByRole("main")).findByRole("alert")).toBeInTheDocument();
  });
});

describe("DRPK-030 TodayView swap", () => {
  it("DRPK-030 AC1: a generated word replaces the main card", async () => {
    const user = userEvent.setup();
    const next: PublicWord = { ...word, id: "2026-10-08-1", term: "Bulkhead" };
    (global.fetch as jest.Mock).mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === "POST" ? jsonResponse(201, next) : jsonResponse(200, word)),
    );
    renderWithSlot(<TodayView dayKey="2026-10-08" demo={false} />);
    await screen.findByRole("heading", { level: 1, name: "Circuit breaker" });
    await user.click(screen.getByRole("button", { name: "Generate new word" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Bulkhead" })).toBeInTheDocument();
    expect(screen.queryByText("Circuit breaker")).not.toBeInTheDocument();
    expect(screen.queryByText("More words today")).not.toBeInTheDocument();
  });
});
