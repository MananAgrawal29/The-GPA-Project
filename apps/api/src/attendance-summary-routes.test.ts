import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { apiErrorSchema, attendanceSummarySchema } from "@gpa/shared";
import { createApp } from "./app.js";
import type { AuthBoundary } from "./auth/session.js";
import * as schema from "./db/schema.js";
import { createSemester } from "./db/semester-repository.js";
import { createSubject } from "./db/subject-repository.js";

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

const apiBodySchema = z.object({
  error: apiErrorSchema.shape.error.optional(),
  summary: attendanceSummarySchema.optional(),
});

type ApiBody = z.infer<typeof apiBodySchema>;

let client: PGlite;
let db: PgliteDatabase<typeof schema>;
let server: Server | null = null;
let unconfiguredServer: Server | null = null;
let baseUrl = "";
let unconfiguredUrl = "";

const stubAuth: AuthBoundary = {
  configured: true,
  middleware: null,
  resolveUserId: (request) => request.header("x-test-user") ?? null,
};

const unconfiguredAuth: AuthBoundary = {
  configured: false,
  middleware: null,
  resolveUserId: () => null,
};

async function listen(app: ReturnType<typeof createApp>): Promise<{
  readonly server: Server;
  readonly url: string;
}> {
  const instance = app.listen(0);
  await new Promise<void>((resolve) => {
    instance.once("listening", resolve);
  });

  const address = instance.address();
  if (address === null || typeof address === "string") {
    throw new Error("API test server did not expose a TCP port");
  }

  return { server: instance, url: `http://127.0.0.1:${address.port}` };
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  const main = await listen(createApp({ auth: stubAuth, database: db }));
  server = main.server;
  baseUrl = main.url;

  const unconfigured = await listen(
    createApp({ auth: unconfiguredAuth, database: db }),
  );
  unconfiguredServer = unconfigured.server;
  unconfiguredUrl = unconfigured.url;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server?.close(() => resolve());
  });
  await new Promise<void>((resolve) => {
    unconfiguredServer?.close(() => resolve());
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
  options: {
    readonly user?: string;
    readonly body?: unknown;
    readonly base?: string;
  } = {},
): Promise<{ readonly status: number; readonly body: ApiBody }> {
  const response = await fetch(`${options.base ?? baseUrl}${path}`, {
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

async function seedUser(): Promise<string> {
  const userId = `user_${crypto.randomUUID()}`;
  await db.insert(schema.users).values({ id: userId });
  return userId;
}

async function seedDatedSemester(userId: string) {
  return createSemester(db, userId, {
    name: "Semester 1",
    academicYear: "2026-27",
    startDate: "2026-07-01",
    endDate: "2026-11-30",
  });
}

async function seedUndatedSemester(userId: string) {
  const [row] = await db
    .insert(schema.semesters)
    .values({ userId, name: "Undated semester", academicYear: "2026-27" })
    .returning();

  return row!;
}

async function seedOccurrence(options: {
  readonly userId: string;
  readonly semesterId: string;
  readonly subjectId: string;
  readonly date: string;
  readonly status?: "scheduled" | "cancelled";
}): Promise<string> {
  const [row] = await db
    .insert(schema.classOccurrences)
    .values({
      semesterId: options.semesterId,
      userId: options.userId,
      subjectId: options.subjectId,
      date: options.date,
      startTime: "09:00",
      endTime: "10:00",
      status: options.status ?? "scheduled",
    })
    .returning({ id: schema.classOccurrences.id });

  return row!.id;
}

async function insertRecord(options: {
  readonly userId: string;
  readonly semesterId: string;
  readonly occurrenceId: string;
  readonly status: "present" | "absent" | "excused";
}): Promise<void> {
  await db.insert(schema.attendanceRecords).values({
    occurrenceId: options.occurrenceId,
    semesterId: options.semesterId,
    userId: options.userId,
    status: options.status,
  });
}

async function seedOneSubjectScenario() {
  const userId = await seedUser();
  const semester = await seedDatedSemester(userId);
  const subject = await createSubject(db, userId, semester.id, {
    name: "Physics",
  });

  const present = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: subject.id,
    date: "2026-07-01",
  });
  const absent = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: subject.id,
    date: "2026-07-02",
  });
  await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: subject.id,
    date: "2026-08-01",
  });

  await insertRecord({
    userId,
    semesterId: semester.id,
    occurrenceId: present,
    status: "present",
  });
  await insertRecord({
    userId,
    semesterId: semester.id,
    occurrenceId: absent,
    status: "absent",
  });

  return { userId, semester, subject };
}

const SUMMARY_PATH = (semesterId: string) =>
  `/semesters/${semesterId}/attendance/summary`;

describe("attendance summary route", () => {
  it("refuses without a session", async () => {
    const { semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`,
    );

    expect(response.status).toBe(401);
    expect(response.body.error?.code).toBe("unauthenticated");
  });

  it("reports an unconfigured server as unavailable", async () => {
    const response = await call(
      "GET",
      `${SUMMARY_PATH("00000000-0000-4000-8000-000000000001")}?asOf=2026-07-31`,
      { user: "user_test", base: unconfiguredUrl },
    );

    expect(response.status).toBe(503);
    expect(response.body.error?.code).toBe("auth_not_configured");
  });

  it("returns 404 for a missing or foreign semester", async () => {
    const { userId, semester } = await seedOneSubjectScenario();
    const other = await seedUser();

    const missing = await call(
      "GET",
      `${SUMMARY_PATH("00000000-0000-4000-8000-000000000999")}?asOf=2026-07-31`,
      { user: userId },
    );
    const foreign = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`,
      { user: other },
    );

    expect(missing.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(foreign.body.error?.code).toBe("semester_not_found");
  });

  it("requires asOf", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call("GET", SUMMARY_PATH(semester.id), {
      user: userId,
    });

    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("validation_failed");
    expect(response.body.error?.issues?.[0]?.path).toBe("asOf");
  });

  it("rejects an invalid asOf", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-13-01`,
      { user: userId },
    );

    expect(response.status).toBe(422);
    expect(response.body.error?.issues?.[0]?.path).toBe("asOf");
  });

  it("rejects a one-sided range", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31&from=2026-07-01`,
      { user: userId },
    );

    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("validation_failed");
  });

  it("rejects a reversed range", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31&from=2026-08-01&to=2026-07-01`,
      { user: userId },
    );

    expect(response.status).toBe(422);
    expect(response.body.error?.message).toContain("on or before");
  });

  it("rejects a range outside the semester", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2025-02-01&from=2025-01-01&to=2025-02-01`,
      { user: userId },
    );

    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("range_outside_semester");
    expect(response.body.error?.message).toContain("does not overlap");
    expect(response.body.error?.issues?.map((issue) => issue.path)).toEqual([
      "fromDate",
      "toDate",
    ]);
  });

  it("requires explicit dates for an undated semester", async () => {
    const userId = await seedUser();
    const semester = await seedUndatedSemester(userId);

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`,
      { user: userId },
    );

    expect(response.status).toBe(422);
    expect(response.body.error?.code).toBe("semester_dates_required");
  });

  it("accepts explicit dates for an undated semester", async () => {
    const userId = await seedUser();
    const semester = await seedUndatedSemester(userId);

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31&from=2026-07-01&to=2026-07-31`,
      { user: userId },
    );

    expect(response.status).toBe(200);
    expect(response.body.summary?.fromDate).toBe("2026-07-01");
    expect(response.body.summary?.toDate).toBe("2026-07-31");
  });

  it("rejects an invalid target", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    for (const target of ["0", "101", "75.5", "abc"]) {
      const response = await call(
        "GET",
        `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31&target=${target}`,
        { user: userId },
      );

      expect(response.status).toBe(422);
      expect(response.body.error?.issues?.[0]?.path).toBe("target");
    }
  });

  it("rejects an invalid subject id", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31&subjectId=nope`,
      { user: userId },
    );

    expect(response.status).toBe(422);
    expect(response.body.error?.issues?.[0]?.path).toBe("subjectId");
  });

  it("returns the pooled summary with a target projection", async () => {
    const { userId, semester, subject } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31&target=75`,
      { user: userId },
    );

    expect(response.status).toBe(200);
    const summary = response.body.summary!;

    expect(summary.asOfDate).toBe("2026-07-31");
    expect(summary.fromDate).toBe("2026-07-01");
    expect(summary.toDate).toBe("2026-11-30");
    expect(summary.generatedOnly).toBe(true);
    expect(summary.totals).toMatchObject({
      totalOccurrenceCount: 3,
      heldCount: 2,
      upcomingCount: 1,
      cancelledCount: 0,
      markedCount: 2,
      presentCount: 1,
      absentCount: 1,
      excusedCount: 0,
      unmarkedCount: 0,
      remainingPotentialCount: 1,
      markedCancelledCount: 0,
    });
    expect(summary.totals.attendancePercentage).toBe(50);
    expect(summary.target).toEqual({
      percent: 75,
      state: "unreachable",
      currentlyAtOrAboveTarget: false,
      maxPossiblePercentage: 66.67,
      neededToReach: null,
      canMiss: null,
    });
    expect(summary.subjects).toHaveLength(1);
    expect(summary.subjects[0]?.subjectId).toBe(subject.id);
    expect(summary.subjects[0]?.subjectName).toBe("Physics");
  });

  it("keeps subject totals to the documented fields", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await fetch(
      `${baseUrl}${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`,
      { headers: { "x-test-user": userId } },
    );
    const body = (await response.json()) as {
      summary: {
        subjects: Array<{
          subjectId: string;
          subjectName: string;
          totals: Record<string, unknown>;
        }>;
      };
    };

    const subject = body.summary.subjects[0]!;

    expect(subject.subjectName).toBe("Physics");
    expect(Object.keys(subject.totals).sort()).toEqual([
      "absentCount",
      "attendancePercentage",
      "cancelledCount",
      "excusedCount",
      "excusedInclusivePercentage",
      "heldCount",
      "markedCancelledCount",
      "markedCount",
      "presentCount",
      "remainingPotentialCount",
      "totalOccurrenceCount",
      "unmarkedCount",
      "upcomingCount",
    ]);
    expect("subjectId" in subject.totals).toBe(false);
    expect("subjectName" in subject.totals).toBe(false);
  });

  it("omits the target block when no target is requested", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const response = await call(
      "GET",
      `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`,
      { user: userId },
    );

    expect(response.status).toBe(200);
    expect(response.body.summary?.target).toBeNull();
    expect(response.body.summary?.subjects[0]?.target).toBeNull();
  });

  it("never writes while serving a summary", async () => {
    const { userId, semester } = await seedOneSubjectScenario();

    const [before] = await db
      .select({ count: sql<number>`(count(*))::int` })
      .from(schema.classOccurrences);

    await call("GET", `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`, {
      user: userId,
    });
    await call("GET", `${SUMMARY_PATH(semester.id)}?asOf=2026-07-31`, {
      user: userId,
    });

    const [after] = await db
      .select({ count: sql<number>`(count(*))::int` })
      .from(schema.classOccurrences);

    expect(after?.count).toBe(before?.count);
  });
});
