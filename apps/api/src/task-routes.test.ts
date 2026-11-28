import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { apiErrorSchema, taskSchema } from "@gpa/shared";
import { createApp } from "./app.js";
import type { AuthBoundary } from "./auth/session.js";
import * as schema from "./db/schema.js";
import { archiveTask, getTask } from "./db/task-repository.js";

/**
 * HTTP tests for the P22 task endpoints.
 *
 * The real Express app runs against the committed migrations applied to
 * an in-memory PostgreSQL (PGlite). The session boundary is injected and
 * reads `x-test-user`, so these tests exercise the route guard, the
 * strict capture contract, and owner scoping without Clerk.
 *
 * Not covered here: a real Clerk session, a real PostgreSQL server, and
 * browser behavior. Those remain documented limitations.
 */

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

const apiBodySchema = z.object({
  error: apiErrorSchema.shape.error.optional(),
  tasks: z.array(taskSchema).optional(),
  task: taskSchema.optional(),
});

type ApiBody = z.infer<typeof apiBodySchema>;

const USER = "user_task_owner";
const OTHER_USER = "user_task_other";

let client: PGlite;
let db: PgliteDatabase<typeof schema>;
let server: Server | null = null;
let baseUrl = "";

const stubAuth: AuthBoundary = {
  configured: true,
  middleware: null,
  resolveUserId: (request) => request.header("x-test-user") ?? null,
};

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  const app = createApp({ auth: stubAuth, database: db });
  server = app.listen(0);
  await new Promise<void>((resolve) => {
    server!.once("listening", resolve);
  });

  const address = server!.address();
  if (address === null || typeof address === "string") {
    throw new Error("API test server did not expose a TCP port");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server?.close(() => resolve());
  });
  await client.close();
});

afterEach(async () => {
  await client.exec("truncate table tasks, subjects, semesters, users cascade");
});

async function call(
  method: string,
  path: string,
  options: { readonly user?: string; readonly body?: unknown } = {},
): Promise<{ readonly status: number; readonly body: ApiBody }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(options.user === undefined ? {} : { "x-test-user": options.user }),
    },
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });

  const body = apiBodySchema.parse(await response.json());
  return { status: response.status, body };
}

/**
 * Calls a freshly built app on its own ephemeral port.
 *
 * The configuration-boundary tests need an app constructed without auth
 * or without a database, which is a different instance from the main one.
 */
async function callOnApp(
  app: Express,
  method: string,
  path: string,
  options: { readonly user?: string; readonly body?: unknown } = {},
): Promise<{ readonly status: number; readonly body: ApiBody }> {
  const appServer = app.listen(0);
  await new Promise<void>((resolve) => {
    appServer.once("listening", resolve);
  });

  const address = appServer.address();

  if (address === null || typeof address === "string") {
    throw new Error("Temporary API test server did not expose a TCP port");
  }

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(options.user === undefined ? {} : { "x-test-user": options.user }),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });

    return {
      status: response.status,
      body: apiBodySchema.parse(await response.json()),
    };
  } finally {
    await new Promise<void>((resolve) => {
      appServer.close(() => resolve());
    });
  }
}

// Idempotent: several tests create more than one task for the same owner.
async function seedUser(userId: string): Promise<void> {
  await db.insert(schema.users).values({ id: userId }).onConflictDoNothing();
}

/** Creates a task through the API so the tests exercise the real route. */
async function postTask(
  title: unknown,
  user = USER,
): Promise<{ readonly status: number; readonly body: ApiBody }> {
  await seedUser(user);
  return call("POST", "/tasks", { user, body: { title } });
}

describe("task route configuration boundaries", () => {
  it("refuses the inbox with 503 when sign-in is not configured", async () => {
    const result = await callOnApp(
      createApp({ database: db }),
      "GET",
      "/tasks",
    );

    expect(result.status).toBe(503);
    expect(result.body.error?.code).toBe("auth_not_configured");
  });

  it("refuses capture with 503 when sign-in is not configured", async () => {
    const result = await callOnApp(
      createApp({ database: db }),
      "POST",
      "/tasks",
      {
        body: { title: "Buy milk" },
      },
    );

    expect(result.status).toBe(503);
    expect(result.body.error?.code).toBe("auth_not_configured");
  });

  it("refuses the inbox with 503 when no database is configured", async () => {
    const result = await callOnApp(
      createApp({ auth: stubAuth }),
      "GET",
      "/tasks",
    );

    expect(result.status).toBe(503);
    expect(result.body.error?.code).toBe("database_not_configured");
  });

  it("refuses capture with 503 when no database is configured", async () => {
    const result = await callOnApp(
      createApp({ auth: stubAuth }),
      "POST",
      "/tasks",
      {
        user: USER,
        body: { title: "Buy milk" },
      },
    );

    expect(result.status).toBe(503);
    expect(result.body.error?.code).toBe("database_not_configured");
  });

  it("refuses an unauthenticated inbox read with 401", async () => {
    const result = await call("GET", "/tasks");

    expect(result.status).toBe(401);
    expect(result.body.error?.code).toBe("unauthenticated");
  });

  it("refuses unauthenticated capture with 401 before validating the body", async () => {
    const result = await call("POST", "/tasks", {
      body: { title: "Buy milk" },
    });

    expect(result.status).toBe(401);
    expect(result.body.error?.code).toBe("unauthenticated");
  });
});

describe("GET /tasks", () => {
  it("returns an empty inbox for an owner with no tasks", async () => {
    await seedUser(USER);

    const result = await call("GET", "/tasks", { user: USER });

    expect(result.status).toBe(200);
    expect(result.body.tasks).toEqual([]);
  });

  it("returns the owner's tasks newest first", async () => {
    const first = await postTask("First task");
    const second = await postTask("Second task");

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const result = await call("GET", "/tasks", { user: USER });

    expect(result.status).toBe(200);
    expect(result.body.tasks?.map((task) => task.title)).toEqual([
      "Second task",
      "First task",
    ]);
  });

  it("hides archived tasks without changing the default list call", async () => {
    const kept = await postTask("Keep this");
    const hidden = await postTask("Archive this");

    const archivedId = hidden.body.task?.id;
    expect(archivedId).toBeDefined();
    await archiveTask(db, USER, archivedId!);

    const result = await call("GET", "/tasks", { user: USER });

    expect(result.status).toBe(200);
    expect(result.body.tasks?.map((task) => task.id)).toEqual([
      kept.body.task?.id,
    ]);

    // Archiving hides the row; it does not delete it.
    expect(await getTask(db, USER, archivedId!)).not.toBeNull();
  });

  it("never returns another owner's tasks", async () => {
    const mine = await postTask("Mine", USER);
    const theirs = await postTask("Theirs", OTHER_USER);

    const mineList = await call("GET", "/tasks", { user: USER });
    const theirList = await call("GET", "/tasks", { user: OTHER_USER });

    expect(mineList.body.tasks?.map((task) => task.id)).toEqual([
      mine.body.task?.id,
    ]);
    expect(theirList.body.tasks?.map((task) => task.id)).toEqual([
      theirs.body.task?.id,
    ]);
  });

  it("applies no status or date filter to a query string", async () => {
    await postTask("Unplanned task");

    const filtered = await call("GET", "/tasks?status=done&due=2026-12-01", {
      user: USER,
    });

    expect(filtered.status).toBe(200);
    expect(filtered.body.tasks?.map((task) => task.title)).toEqual([
      "Unplanned task",
    ]);
  });
});

describe("POST /tasks", () => {
  it("creates a task from a title alone and applies every default", async () => {
    await seedUser(USER);

    const result = await call("POST", "/tasks", {
      user: USER,
      body: { title: "Buy milk" },
    });

    expect(result.status).toBe(201);
    expect(result.body.error).toBeUndefined();

    const task = result.body.task;
    expect(task).toBeDefined();
    expect(task).toMatchObject({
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
      userId: USER,
    });
    expect(task?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(task!.createdAt).toISOString()).toBe(task?.createdAt);
    expect(new Date(task!.updatedAt).toISOString()).toBe(task?.updatedAt);
  });

  it("trims the title before storing it", async () => {
    const result = await postTask("  Read chapter 4  ");

    expect(result.status).toBe(201);
    expect(result.body.task?.title).toBe("Read chapter 4");
  });

  it("accepts a 200-character title and stores it whole", async () => {
    const title = "a".repeat(200);

    const result = await postTask(title);

    expect(result.status).toBe(201);
    expect(result.body.task?.title).toBe(title);
    expect(result.body.task?.title).toHaveLength(200);
  });

  it("refuses a 201-character title with a title issue", async () => {
    await seedUser(USER);

    const result = await call("POST", "/tasks", {
      user: USER,
      body: { title: "a".repeat(201) },
    });

    expect(result.status).toBe(422);
    expect(result.body.error?.code).toBe("validation_failed");
    expect(result.body.error?.issues?.[0]?.path).toBe("title");
    expect(result.body.task).toBeUndefined();
  });

  it("refuses a missing title", async () => {
    await seedUser(USER);

    const result = await call("POST", "/tasks", { user: USER, body: {} });

    expect(result.status).toBe(422);
    expect(result.body.error?.issues?.[0]?.path).toBe("title");
  });

  it("refuses a request with no body at all", async () => {
    await seedUser(USER);

    const result = await call("POST", "/tasks", { user: USER });

    expect(result.status).toBe(422);
    expect(result.body.error?.code).toBe("validation_failed");
  });

  it("refuses empty and whitespace-only titles", async () => {
    await seedUser(USER);

    for (const title of ["", "   ", "\t", "\n", " \t\n "]) {
      const result = await call("POST", "/tasks", {
        user: USER,
        body: { title },
      });

      expect(result.status).toBe(422);
      expect(result.body.error?.issues?.[0]?.path).toBe("title");
    }

    const list = await call("GET", "/tasks", { user: USER });
    expect(list.body.tasks).toEqual([]);
  });

  it("refuses a non-object JSON body", async () => {
    await seedUser(USER);

    const result = await call("POST", "/tasks", { user: USER, body: [] });

    expect(result.status).toBe(422);
    expect(result.body.error?.code).toBe("validation_failed");
  });

  it("ignores no unexpected field: each one is refused and writes nothing", async () => {
    await seedUser(USER);

    const semesterId = "00000000-0000-4000-8000-000000000001";
    const subjectId = "00000000-0000-4000-8000-000000000002";

    const rejected: readonly Record<string, unknown>[] = [
      { title: "Task", userId: OTHER_USER },
      { title: "Task", status: "done" },
      { title: "Task", status: "todo" },
      { title: "Task", priority: "urgent" },
      { title: "Task", notes: "A note" },
      { title: "Task", dueDate: "2026-12-01" },
      { title: "Task", scheduledDate: "2026-12-01" },
      { title: "Task", scheduledDate: "2026-12-01", scheduledTime: "09:05" },
      { title: "Task", estimatedMinutes: 30 },
      { title: "Task", semesterId },
      { title: "Task", semesterId, subjectId },
    ];

    for (const body of rejected) {
      const result = await call("POST", "/tasks", { user: USER, body });

      expect(result.status).toBe(422);
      expect(result.body.error?.code).toBe("validation_failed");
      expect(result.body.error?.issues?.length).toBeGreaterThan(0);
      expect(result.body.task).toBeUndefined();
    }

    const list = await call("GET", "/tasks", { user: USER });
    expect(list.body.tasks).toEqual([]);
  });

  it("takes the owner from the session, not from the request", async () => {
    await seedUser(USER);
    await seedUser(OTHER_USER);

    const result = await call("POST", "/tasks", {
      user: USER,
      body: { title: "Session-owned" },
    });

    expect(result.status).toBe(201);
    expect(result.body.task?.userId).toBe(USER);

    const otherList = await call("GET", "/tasks", { user: OTHER_USER });
    expect(otherList.body.tasks).toEqual([]);
  });

  it("allows two tasks with the same title", async () => {
    const first = await postTask("Call the bank");
    const second = await postTask("Call the bank");

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.task?.id).not.toBe(second.body.task?.id);

    const list = await call("GET", "/tasks", { user: USER });
    expect(list.body.tasks).toHaveLength(2);
  });

  it("returns a task that satisfies the shared contract", async () => {
    const created = await postTask("Validated task");

    expect(created.status).toBe(201);

    const reparsed = taskSchema.safeParse(created.body.task);
    expect(reparsed.success).toBe(true);
  });
});
