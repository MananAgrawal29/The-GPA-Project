import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@gpa/shared";
import TasksPage from "./TasksPage";

/**
 * Browser-side tests for task capture and the inbox.
 *
 * `fetch` is stubbed with a small in-memory API, so these cover the
 * requests and rendering the page controls. They do not exercise the
 * Express API, PostgreSQL, or a real Clerk session; those boundaries are
 * covered by the API suite and documented limitations.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function errorBody(
  code: string,
  message: string,
  issues?: readonly { path: string; message: string }[],
): unknown {
  return {
    error: { code, message, ...(issues === undefined ? {} : { issues }) },
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  const createdAt = "2026-11-28T09:00:00.000Z";

  return {
    id: "00000000-0000-4000-8000-000000000101",
    userId: "user_owner",
    title: "Buy milk",
    notes: null,
    status: "inbox",
    priority: "normal",
    dueDate: null,
    scheduledDate: null,
    scheduledTime: null,
    estimatedMinutes: null,
    semesterId: null,
    subjectId: null,
    completedAt: null,
    archivedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

interface FakeApiOptions {
  readonly tasks?: readonly Task[];
  readonly failList?: Response;
  readonly failFirstList?: Response;
  readonly failCreate?: Response;
  /** Responses returned by the first captures, in order, before success. */
  readonly postFailures?: readonly Response[];
  readonly createGate?: Promise<void>;
}

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

function installFakeApi(options: FakeApiOptions = {}) {
  const calls: RecordedCall[] = [];
  let tasks = [...(options.tasks ?? [])];
  let listCalls = 0;
  let created = 0;
  const postFailures = [...(options.postFailures ?? [])];

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body: unknown =
        init?.body === undefined ? undefined : JSON.parse(String(init.body));
      calls.push({ url, method, body });

      if (method === "GET") {
        listCalls += 1;

        if (options.failFirstList !== undefined && listCalls === 1) {
          return options.failFirstList;
        }

        if (options.failList !== undefined) {
          return options.failList;
        }

        return jsonResponse({ tasks });
      }

      const queuedFailure = postFailures.shift();

      if (queuedFailure !== undefined) {
        return queuedFailure;
      }

      if (options.createGate !== undefined) {
        await options.createGate;
      }

      if (options.failCreate !== undefined) {
        return options.failCreate;
      }

      created += 1;
      const title = (body as { title: string }).title;
      const task = makeTask({
        id: `00000000-0000-4000-8000-00000000020${created}`,
        title,
        createdAt: `2026-11-28T10:0${created}:00.000Z`,
        updatedAt: `2026-11-28T10:0${created}:00.000Z`,
      });
      tasks = [task, ...tasks];

      return jsonResponse({ task }, 201);
    },
  );

  vi.stubGlobal("fetch", fetchMock);

  return { calls };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <TasksPage />
    </MemoryRouter>,
  );
}

function titleInput(): HTMLInputElement {
  return screen.getByLabelText("Task title") as HTMLInputElement;
}

function addButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Add task" }) as HTMLButtonElement;
}

async function fillTitle(value: string): Promise<void> {
  fireEvent.change(titleInput(), { target: { value } });
  await waitFor(() => expect(titleInput().value).toBe(value));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("task inbox page", () => {
  it("renders one heading, the capture field, and focuses it", async () => {
    installFakeApi();
    renderPage();

    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe("Tasks");
    expect(titleInput()).toBeTruthy();
    expect(document.activeElement).toBe(titleInput());

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );
  });

  it("shows a loading state before the list arrives", () => {
    installFakeApi();
    renderPage();

    expect(screen.getByText(/Loading tasks…/i)).toBeTruthy();
  });

  it("shows an empty inbox rather than a zero", async () => {
    installFakeApi();
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );
    expect(screen.queryByText(/^0 tasks$/)).toBeNull();
  });

  it("lists the captured tasks the server returned", async () => {
    installFakeApi({
      tasks: [
        makeTask({ title: "Submit assignment" }),
        makeTask({
          id: "00000000-0000-4000-8000-000000000102",
          title: "Read chapter 4",
        }),
      ],
    });
    renderPage();

    const list = await screen.findByRole("list", { name: "Task inbox" });

    expect(list.textContent).toContain("Submit assignment");
    expect(list.textContent).toContain("Read chapter 4");
    expect(list.textContent).toContain("Captured 2026-11-28");
  });

  it("requests exactly the /tasks path", async () => {
    const api = installFakeApi();
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    expect(api.calls[0]?.url).toBe("/tasks");
    expect(api.calls[0]?.method).toBe("GET");
  });

  it("captures a task when the form is submitted with Enter", async () => {
    const api = installFakeApi();
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Buy milk");
    fireEvent.submit(titleInput().closest("form")!);

    const created = await screen.findByRole("list", { name: "Task inbox" });

    expect(created.textContent).toContain("Buy milk");
    expect(screen.getByText(/Buy milk was added to your inbox/i)).toBeTruthy();
    expect(titleInput().value).toBe("");

    const post = api.calls.find((call) => call.method === "POST");
    expect(post?.url).toBe("/tasks");
    // The capture contract is a title and nothing else.
    expect(post?.body).toEqual({ title: "Buy milk" });
  });

  it("captures a task from the button", async () => {
    installFakeApi();
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Call the bank");
    fireEvent.click(addButton());

    expect(
      await screen.findByText(/Call the bank was added to your inbox/i),
    ).toBeTruthy();
  });

  it("reloads the list from the server after a capture", async () => {
    const api = installFakeApi();
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );
    expect(api.calls.filter((call) => call.method === "GET")).toHaveLength(1);

    await fillTitle("Buy milk");
    fireEvent.click(addButton());

    await waitFor(() =>
      expect(api.calls.filter((call) => call.method === "GET")).toHaveLength(2),
    );
    expect(
      await screen.findByRole("list", { name: "Task inbox" }),
    ).toBeTruthy();
  });

  it("disables the field and button while the capture is in flight", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    installFakeApi({ createGate: gate });
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Slow task");
    fireEvent.click(addButton());

    await waitFor(() => expect(titleInput().disabled).toBe(true));
    expect(
      (screen.getByRole("button", { name: "Adding…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    release?.();

    await waitFor(() =>
      expect(
        screen.getByText(/Slow task was added to your inbox/i),
      ).toBeTruthy(),
    );
  });

  it("refuses a blank title without calling the API", async () => {
    const api = installFakeApi();
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    fireEvent.click(addButton());

    expect(await screen.findByText("Title is required.")).toBeTruthy();
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("renders a server validation issue on the title", async () => {
    installFakeApi({
      failCreate: jsonResponse(
        errorBody("validation_failed", "Some of those details are not valid.", [
          { path: "title", message: "Title must be 200 characters or fewer." },
        ]),
        422,
      ),
    });
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Too long");
    fireEvent.click(addButton());

    expect(
      await screen.findByText("Title must be 200 characters or fewer."),
    ).toBeTruthy();
    expect(titleInput().getAttribute("aria-invalid")).toBe("true");
  });

  it("clears the stale server issue once the title changes", async () => {
    installFakeApi({
      failCreate: jsonResponse(
        errorBody("validation_failed", "Some of those details are not valid.", [
          { path: "title", message: "Title must be 200 characters or fewer." },
        ]),
        422,
      ),
    });
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Too long");
    fireEvent.click(addButton());

    expect(
      await screen.findByText("Title must be 200 characters or fewer."),
    ).toBeTruthy();
    expect(
      screen.getByText("Some of those details are not valid."),
    ).toBeTruthy();
    expect(titleInput().getAttribute("aria-invalid")).toBe("true");

    await fillTitle("Too long, edited");

    // The issue described the refused title, so it goes when that changes.
    await waitFor(() =>
      expect(
        screen.queryByText("Title must be 200 characters or fewer."),
      ).toBeNull(),
    );
    expect(
      screen.queryByText("Some of those details are not valid."),
    ).toBeNull();
    expect(titleInput().getAttribute("aria-invalid")).not.toBe("true");
    expect(titleInput().value).toBe("Too long, edited");
  });

  it("keeps the typed title after a failed capture", async () => {
    installFakeApi({
      failCreate: jsonResponse(
        errorBody("validation_failed", "Try a shorter title."),
        422,
      ),
    });
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Keep me");
    fireEvent.click(addButton());

    expect(await screen.findByText("Try a shorter title.")).toBeTruthy();
    expect(titleInput().value).toBe("Keep me");
  });

  it("shows the sign-in state when the list returns 401", async () => {
    installFakeApi({
      failList: jsonResponse(
        errorBody("unauthenticated", "Sign in to continue."),
        401,
      ),
    });
    renderPage();

    expect(await screen.findByText("Sign in required")).toBeTruthy();
    expect(screen.queryByLabelText("Task title")).toBeNull();
  });

  it("shows the unavailable state when the API returns 503", async () => {
    installFakeApi({
      failList: jsonResponse(
        errorBody(
          "auth_not_configured",
          "Sign-in is not configured on this server, so personal data is unavailable.",
        ),
        503,
      ),
    });
    renderPage();

    expect(await screen.findByText("Tasks are unavailable")).toBeTruthy();
    expect(screen.queryByLabelText("Task title")).toBeNull();
  });

  it("enters the sign-in state when capture returns 401 and keeps the draft", async () => {
    installFakeApi({
      postFailures: [
        jsonResponse(errorBody("unauthenticated", "Sign in to continue."), 401),
      ],
    });
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Draft task");
    fireEvent.click(addButton());

    expect(await screen.findByText("Sign in required")).toBeTruthy();
    expect(screen.queryByLabelText("Task title")).toBeNull();

    // Recovering the session reloads the page; the draft was never lost.
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );
    expect(titleInput().value).toBe("Draft task");
  });

  it("enters the unavailable state when capture returns 503 and keeps the draft", async () => {
    installFakeApi({
      postFailures: [
        jsonResponse(
          errorBody(
            "auth_not_configured",
            "Sign-in is not configured on this server, so personal data is unavailable.",
          ),
          503,
        ),
      ],
    });
    renderPage();

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );

    await fillTitle("Draft task");
    fireEvent.click(addButton());

    expect(await screen.findByText("Tasks are unavailable")).toBeTruthy();
    expect(screen.queryByLabelText("Task title")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.getByText(/Nothing captured yet/i)).toBeTruthy(),
    );
    expect(titleInput().value).toBe("Draft task");
  });

  it("reports a generic failure and recovers on retry", async () => {
    installFakeApi({
      failFirstList: jsonResponse(
        errorBody("internal_error", "Unexpected server error"),
        500,
      ),
    });
    renderPage();

    expect(await screen.findByText("Could not load tasks")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText(/Nothing captured yet/i)).toBeTruthy();
  });
});
