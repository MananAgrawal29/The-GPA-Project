import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  apiErrorSchema,
  attendanceHistoryResponseSchema,
  attendanceRecordSchema,
  classOccurrenceSchema,
} from "@gpa/shared";
import { createApp } from "./app.js";
import type { AuthBoundary } from "./auth/session.js";
import * as schema from "./db/schema.js";
import { createSemester } from "./db/semester-repository.js";
import { createSubject } from "./db/subject-repository.js";
import { createTimetableSlot } from "./db/timetable-slot-repository.js";
import {
  getAttendance,
  listAttendanceHistory,
} from "./db/attendance-repository.js";

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

const apiBodySchema = z.object({
  error: apiErrorSchema.shape.error.optional(),
  records: z.array(attendanceRecordSchema).optional(),
  record: attendanceRecordSchema.optional(),
  occurrences: z.array(classOccurrenceSchema).optional(),
});

type ApiBody = z.infer<typeof apiBodySchema>;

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
  await client.exec(
    "truncate table attendance_record_history, attendance_records, class_occurrences, day_exception_slots, day_exceptions, timetable_slots, subjects, semesters, users cascade",
  );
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

async function seedOccurrence(userId: string) {
  const semester = await createSemester(db, userId, {
    name: "Semester 1",
    academicYear: "2026-27",
    startDate: "2026-07-01",
    endDate: "2026-07-31",
  });

  const subject = await createSubject(db, userId, semester.id, {
    name: "Physics",
  });

  await createTimetableSlot(db, userId, semester.id, {
    subjectId: subject.id,
    dayOfWeek: 3,
    startTime: "09:00",
    endTime: "10:00",
  });

  const gen = await call(
    "POST",
    `/semesters/${semester.id}/class-occurrences/generate`,
    {
      user: userId,
      body: { fromDate: "2026-07-01", toDate: "2026-07-31" },
    },
  );
  const occurrence = gen.body.occurrences![0]!;

  return { userId, semester, occurrence };
}

describe("attendance routes", () => {
  it("requires authentication for list", async () => {
    const response = await call(
      "GET",
      "/semesters/00000000-0000-0000-0000-000000000000/attendance",
    );
    expect(response.status).toBe(401);
  });

  it("returns 503 without a database", async () => {
    const app = createApp({ auth: stubAuth });
    const noDbServer = app.listen(0);
    await new Promise<void>((resolve) => noDbServer.once("listening", resolve));
    const address = noDbServer.address();
    const port =
      typeof address === "string" || address === null ? 0 : address.port;
    const response = await fetch(
      `http://127.0.0.1:${port}/semesters/00000000-0000-0000-0000-000000000000/attendance`,
      { headers: { "x-test-user": "u" } },
    );
    expect(response.status).toBe(503);
    await new Promise<void>((resolve) => noDbServer.close(() => resolve()));
  });

  it("loads attendance for an authenticated user", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    const created = await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "present", note: "on time" },
    });
    expect(created.status).toBe(201);

    const listed = await call(
      "GET",
      `/semesters/${semester.id}/attendance?from=2026-07-01&to=2026-07-31`,
      { user: userId },
    );
    expect(listed.status).toBe(200);
    expect(listed.body.records).toHaveLength(1);
  });

  it("rejects cross-user semester access", async () => {
    const owner = `user_${crypto.randomUUID()}`;
    const other = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values([{ id: owner }, { id: other }]);
    const { semester } = await seedOccurrence(owner);

    const response = await call("GET", `/semesters/${semester.id}/attendance`, {
      user: other,
    });
    expect(response.status).toBe(404);
  });

  it("rejects cross-semester occurrence on create", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const a = await seedOccurrence(userId);
    const b = await seedOccurrence(userId);

    const response = await call(
      "POST",
      `/semesters/${a.semester.id}/attendance`,
      {
        user: userId,
        body: { occurrenceId: b.occurrence.id, status: "present" },
      },
    );
    expect(response.status).toBe(404);
  });

  it("marks an unmarked occurrence", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    const created = await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "absent" },
    });
    expect(created.status).toBe(201);
    expect(created.body.record?.status).toBe("absent");
    expect(created.body.record?.note).toBeNull();
  });

  it("corrects an existing mark preserving omitted note", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "present", note: "ok" },
    });

    const patched = await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/${occurrence.id}`,
      { user: userId, body: { status: "absent" } },
    );
    expect(patched.status).toBe(200);
    expect(patched.body.record?.status).toBe("absent");
    expect(patched.body.record?.note).toBe("ok");
  });

  it("clears note with explicit null", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "present", note: "ok" },
    });

    const patched = await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/${occurrence.id}`,
      { user: userId, body: { note: null } },
    );
    expect(patched.status).toBe(200);
    expect(patched.body.record?.note).toBeNull();
    expect(patched.body.record?.status).toBe("present");
  });

  it("rejects duplicate create", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "present" },
    });

    const duplicate = await call(
      "POST",
      `/semesters/${semester.id}/attendance`,
      {
        user: userId,
        body: { occurrenceId: occurrence.id, status: "absent" },
      },
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error?.code).toBe("attendance_conflict");
  });

  it("rejects marking a cancelled occurrence", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.classOccurrences)
      .set({ status: "cancelled" })
      .where(eq(schema.classOccurrences.id, occurrence.id));

    const response = await call(
      "POST",
      `/semesters/${semester.id}/attendance`,
      {
        user: userId,
        body: { occurrenceId: occurrence.id, status: "present" },
      },
    );
    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("occurrence_not_schedulable");
  });

  it("rejects invalid status", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    const response = await call(
      "POST",
      `/semesters/${semester.id}/attendance`,
      {
        user: userId,
        body: { occurrenceId: occurrence.id, status: "maybe" },
      },
    );
    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("validation_failed");
  });

  it("rejects empty note string", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    const response = await call(
      "POST",
      `/semesters/${semester.id}/attendance`,
      {
        user: userId,
        body: { occurrenceId: occurrence.id, status: "present", note: "" },
      },
    );
    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("validation_failed");
  });

  it("rejects empty patch", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "present" },
    });

    const patched = await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/${occurrence.id}`,
      { user: userId, body: {} },
    );
    // empty patch short-circuits successfully (P17 behavior)
    expect(patched.status).toBe(200);
  });

  it("creates history via repository", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    await call("POST", `/semesters/${semester.id}/attendance`, {
      user: userId,
      body: { occurrenceId: occurrence.id, status: "present" },
    });

    const record = await getAttendance(db, userId, semester.id, occurrence.id);
    const history = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record!.id,
    );
    expect(history.length).toBe(1);
    expect(history[0]?.previousStatus).toBeNull();
    expect(history[0]?.newStatus).toBe("present");
  });

  it("returns 404 for invalid occurrence id on patch", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester } = await seedOccurrence(userId);

    const response = await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/not-a-uuid`,
      { user: userId, body: { status: "absent" } },
    );
    expect(response.status).toBe(404);
  });
});

describe("attendance history routes", () => {
  async function historyCall(
    user: string | undefined,
    semesterId: string,
    occurrenceId: string,
  ): Promise<{ readonly status: number; readonly json: unknown }> {
    const response = await fetch(
      `${baseUrl}/semesters/${semesterId}/attendance/${occurrenceId}/history`,
      {
        headers: user === undefined ? {} : { "x-test-user": user },
      },
    );

    return {
      status: response.status,
      json: (await response.json()) as unknown,
    };
  }

  async function seedMarkedOccurrence(userId: string) {
    await db.insert(schema.users).values({ id: userId }).onConflictDoNothing();
    const seeded = await seedOccurrence(userId);

    await call("POST", `/semesters/${seeded.semester.id}/attendance`, {
      user: userId,
      body: {
        occurrenceId: seeded.occurrence.id,
        status: "present",
        note: "On time",
      },
    });

    return seeded;
  }

  it("requires authentication", async () => {
    const result = await historyCall(
      undefined,
      "00000000-0000-0000-0000-000000000000",
      "00000000-0000-0000-0000-000000000000",
    );

    expect(result.status).toBe(401);
    const body = z
      .object({ error: apiErrorSchema.shape.error })
      .parse(result.json);
    expect(body.error.code).toBe("unauthenticated");
  });

  it("returns 503 without a database", async () => {
    const app = createApp({ auth: stubAuth });
    const noDbServer = app.listen(0);
    await new Promise<void>((resolve) => noDbServer.once("listening", resolve));
    const address = noDbServer.address();
    const port =
      typeof address === "string" || address === null ? 0 : address.port;

    const response = await fetch(
      `http://127.0.0.1:${port}/semesters/00000000-0000-0000-0000-000000000000/attendance/00000000-0000-0000-0000-000000000000/history`,
      { headers: { "x-test-user": "u" } },
    );

    expect(response.status).toBe(503);
    await new Promise<void>((resolve) => noDbServer.close(() => resolve()));
  });

  it("returns 404 for a foreign semester", async () => {
    const owner = `user_${crypto.randomUUID()}`;
    const other = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values([{ id: owner }, { id: other }]);
    const { semester, occurrence } = await seedMarkedOccurrence(owner);

    const result = await historyCall(other, semester.id, occurrence.id);

    expect(result.status).toBe(404);
    const body = z
      .object({ error: apiErrorSchema.shape.error })
      .parse(result.json);
    expect(body.error.code).toBe("semester_not_found");
  });

  it("returns 404 for an unknown occurrence", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester } = await seedOccurrence(userId);

    const result = await historyCall(
      userId,
      semester.id,
      "00000000-0000-0000-0000-000000000000",
    );

    expect(result.status).toBe(404);
    const body = z
      .object({ error: apiErrorSchema.shape.error })
      .parse(result.json);
    expect(body.error.code).toBe("class_occurrence_not_found");
  });

  it("returns 404 for an occurrence in another semester", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const first = await seedOccurrence(userId);
    const second = await seedOccurrence(userId);

    const result = await historyCall(
      userId,
      first.semester.id,
      second.occurrence.id,
    );

    expect(result.status).toBe(404);
    const body = z
      .object({ error: apiErrorSchema.shape.error })
      .parse(result.json);
    expect(body.error.code).toBe("class_occurrence_not_found");
  });

  it("returns 404 for an invalid occurrence id", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester } = await seedOccurrence(userId);

    const result = await historyCall(userId, semester.id, "not-a-uuid");

    expect(result.status).toBe(404);
  });

  it("returns an empty history for an owned but unmarked occurrence", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: userId });
    const { semester, occurrence } = await seedOccurrence(userId);

    const result = await historyCall(userId, semester.id, occurrence.id);

    expect(result.status).toBe(200);
    expect(Object.keys(result.json as object)).toEqual(["history"]);
    const body = attendanceHistoryResponseSchema.parse(result.json);
    expect(body.history).toEqual([]);
  });

  it("returns the initial mark entry", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    const { semester, occurrence } = await seedMarkedOccurrence(userId);

    const result = await historyCall(userId, semester.id, occurrence.id);

    expect(result.status).toBe(200);
    const body = attendanceHistoryResponseSchema.parse(result.json);
    expect(body.history).toHaveLength(1);
    expect(body.history[0]!.previousStatus).toBeNull();
    expect(body.history[0]!.previousNote).toBeNull();
    expect(body.history[0]!.newStatus).toBe("present");
    expect(body.history[0]!.newNote).toBe("On time");
    expect(body.history[0]!.actorUserId).toBe(userId);
    expect(body.history[0]!.userId).toBe(userId);
    expect(body.history[0]!.semesterId).toBe(semester.id);
  });

  it("returns exact chronological transitions", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    const { semester, occurrence } = await seedMarkedOccurrence(userId);

    await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/${occurrence.id}`,
      { user: userId, body: { status: "excused", note: "Doctor" } },
    );
    await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/${occurrence.id}`,
      { user: userId, body: { status: "absent", note: "Forgot" } },
    );
    await call(
      "PATCH",
      `/semesters/${semester.id}/attendance/${occurrence.id}`,
      { user: userId, body: { note: null } },
    );

    const result = await historyCall(userId, semester.id, occurrence.id);

    expect(result.status).toBe(200);
    const body = attendanceHistoryResponseSchema.parse(result.json);
    expect(
      body.history.map((entry) => [
        entry.previousStatus,
        entry.previousNote,
        entry.newStatus,
        entry.newNote,
      ]),
    ).toEqual([
      [null, null, "present", "On time"],
      ["present", "On time", "excused", "Doctor"],
      ["excused", "Doctor", "absent", "Forgot"],
      ["absent", "Forgot", "absent", null],
    ]);
  });

  it("returns only the documented fields", async () => {
    const userId = `user_${crypto.randomUUID()}`;
    const { semester, occurrence } = await seedMarkedOccurrence(userId);

    const result = await historyCall(userId, semester.id, occurrence.id);

    expect(result.status).toBe(200);
    const json = result.json as { history: Record<string, unknown>[] };
    expect(Object.keys(json)).toEqual(["history"]);
    expect(Object.keys(json.history[0]!).sort()).toEqual([
      "actorUserId",
      "attendanceRecordId",
      "changedAt",
      "id",
      "newNote",
      "newStatus",
      "previousNote",
      "previousStatus",
      "semesterId",
      "userId",
    ]);
  });

  it("does not disclose another user's history", async () => {
    const owner = `user_${crypto.randomUUID()}`;
    const other = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values([{ id: owner }, { id: other }]);
    const { semester, occurrence } = await seedMarkedOccurrence(owner);

    const result = await historyCall(other, semester.id, occurrence.id);

    expect(result.status).toBe(404);
    expect(result.json).not.toHaveProperty("history");
  });
});
