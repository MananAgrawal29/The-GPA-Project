import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "./schema.js";
import { createSemester } from "./semester-repository.js";
import { createSubject } from "./subject-repository.js";
import { createAttendance } from "./attendance-repository.js";
import { getAttendanceSummaryCounts } from "./attendance-summary-repository.js";
import {
  buildAttendanceTotals,
  sumAttendanceCounts,
} from "../domain/attendance-summary.js";

const MIGRATIONS_FOLDER = fileURLToPath(
  new URL("../../drizzle", import.meta.url),
);

let client: PGlite;
let db: PgliteDatabase<typeof schema>;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
});

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await client.exec(
    "truncate table attendance_record_history, attendance_records, class_occurrences, day_exception_slots, day_exceptions, timetable_slots, subjects, semesters, users cascade",
  );
});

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

async function mark(
  userId: string,
  semesterId: string,
  occurrenceId: string,
  status: "present" | "absent" | "excused",
): Promise<void> {
  await createAttendance(db, userId, semesterId, occurrenceId, {
    occurrenceId,
    status,
    note: null,
  });
}

/** Two subjects across every category, plus a record on a cancelled class. */
async function seedScenario() {
  const userId = await seedUser();
  const semester = await seedDatedSemester(userId);
  const physics = await createSubject(db, userId, semester.id, {
    name: "Physics",
  });
  const chemistry = await createSubject(db, userId, semester.id, {
    name: "Chemistry",
  });

  const physicsPresent = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: physics.id,
    date: "2026-07-01",
  });
  const physicsAbsent = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: physics.id,
    date: "2026-07-02",
  });
  const physicsExcused = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: physics.id,
    date: "2026-07-03",
  });
  await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: physics.id,
    date: "2026-07-04",
  });
  await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: physics.id,
    date: "2026-07-05",
  });
  const physicsCancelled = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: physics.id,
    date: "2026-07-06",
    status: "cancelled",
  });

  const chemistryPresentOne = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: chemistry.id,
    date: "2026-07-01",
  });
  const chemistryPresentTwo = await seedOccurrence({
    userId,
    semesterId: semester.id,
    subjectId: chemistry.id,
    date: "2026-07-02",
  });

  await mark(userId, semester.id, physicsPresent, "present");
  await mark(userId, semester.id, physicsAbsent, "absent");
  await mark(userId, semester.id, physicsExcused, "excused");
  await mark(userId, semester.id, chemistryPresentOne, "present");
  await mark(userId, semester.id, chemistryPresentTwo, "present");

  // A record that outlived its class being cancelled: excluded from every
  // status count, reported as a diagnostic.
  await db.insert(schema.attendanceRecords).values({
    occurrenceId: physicsCancelled,
    semesterId: semester.id,
    userId,
    status: "present",
  });

  return { userId, semester, physics, chemistry };
}

const RANGE = {
  fromDate: "2026-07-01",
  toDate: "2026-07-31",
  asOf: "2026-07-04",
};

describe("attendance summary aggregate", () => {
  it("groups counts by subject and pools the totals", async () => {
    const { userId, semester, physics, chemistry } = await seedScenario();

    const rows = await getAttendanceSummaryCounts(
      db,
      userId,
      semester.id,
      RANGE,
    );

    expect(rows.map((row) => row.subjectName)).toEqual([
      "Chemistry",
      "Physics",
    ]);

    const chemistryRow = rows.find((row) => row.subjectId === chemistry.id)!;
    expect(chemistryRow).toMatchObject({
      totalOccurrenceCount: 2,
      heldCount: 2,
      upcomingCount: 0,
      cancelledCount: 0,
      markedCount: 2,
      presentCount: 2,
      absentCount: 0,
      excusedCount: 0,
      markedCancelledCount: 0,
    });

    const physicsRow = rows.find((row) => row.subjectId === physics.id)!;
    expect(physicsRow).toMatchObject({
      totalOccurrenceCount: 6,
      heldCount: 4,
      upcomingCount: 1,
      cancelledCount: 1,
      markedCount: 3,
      presentCount: 1,
      absentCount: 1,
      excusedCount: 1,
      markedCancelledCount: 1,
    });

    const totals = buildAttendanceTotals(sumAttendanceCounts(rows));

    expect(totals).toMatchObject({
      totalOccurrenceCount: 8,
      heldCount: 6,
      upcomingCount: 1,
      cancelledCount: 1,
      markedCount: 5,
      presentCount: 3,
      absentCount: 1,
      excusedCount: 1,
      unmarkedCount: 1,
      remainingPotentialCount: 2,
      markedCancelledCount: 1,
    });
    expect(totals.attendancePercentage).toBe(60);
    expect(totals.excusedInclusivePercentage).toBe(80);

    // Invariants hold on the pooled totals and on every subject row.
    for (const row of [totals, ...rows.map(buildAttendanceTotals)]) {
      expect(row.totalOccurrenceCount).toBe(
        row.heldCount + row.upcomingCount + row.cancelledCount,
      );
      expect(row.heldCount).toBe(row.markedCount + row.unmarkedCount);
      expect(row.markedCount).toBe(
        row.presentCount + row.absentCount + row.excusedCount,
      );
      expect(row.remainingPotentialCount).toBe(
        row.unmarkedCount + row.upcomingCount,
      );
    }
  });

  it("treats the asOf date itself as held and the next day as upcoming", async () => {
    const userId = await seedUser();
    const semester = await seedDatedSemester(userId);
    const subject = await createSubject(db, userId, semester.id, {
      name: "Physics",
    });

    const boundary = await seedOccurrence({
      userId,
      semesterId: semester.id,
      subjectId: subject.id,
      date: "2026-07-04",
    });
    await seedOccurrence({
      userId,
      semesterId: semester.id,
      subjectId: subject.id,
      date: "2026-07-05",
    });
    await mark(userId, semester.id, boundary, "present");

    const rows = await getAttendanceSummaryCounts(db, userId, semester.id, {
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
      asOf: "2026-07-04",
    });
    const totals = buildAttendanceTotals(sumAttendanceCounts(rows));

    expect(totals.heldCount).toBe(1);
    expect(totals.markedCount).toBe(1);
    expect(totals.upcomingCount).toBe(1);
    expect(totals.unmarkedCount).toBe(0);
  });

  it("treats range boundaries as inclusive", async () => {
    const userId = await seedUser();
    const semester = await seedDatedSemester(userId);
    const subject = await createSubject(db, userId, semester.id, {
      name: "Physics",
    });

    for (const date of [
      "2026-06-30",
      "2026-07-01",
      "2026-07-31",
      "2026-08-01",
    ]) {
      await seedOccurrence({
        userId,
        semesterId: semester.id,
        subjectId: subject.id,
        date,
      });
    }

    const rows = await getAttendanceSummaryCounts(db, userId, semester.id, {
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
      asOf: "2026-07-31",
    });
    const totals = buildAttendanceTotals(sumAttendanceCounts(rows));

    expect(totals.totalOccurrenceCount).toBe(2);
    expect(totals.heldCount).toBe(2);
  });

  it("narrows to one subject when a subject filter is supplied", async () => {
    const { userId, semester, physics } = await seedScenario();

    const rows = await getAttendanceSummaryCounts(db, userId, semester.id, {
      ...RANGE,
      subjectId: physics.id,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.subjectId).toBe(physics.id);
    expect(
      buildAttendanceTotals(sumAttendanceCounts(rows)).totalOccurrenceCount,
    ).toBe(6);
  });

  it("returns no rows for an empty range", async () => {
    const { userId, semester } = await seedScenario();

    const rows = await getAttendanceSummaryCounts(db, userId, semester.id, {
      fromDate: "2026-09-01",
      toDate: "2026-09-30",
      asOf: "2026-09-30",
    });

    expect(rows).toEqual([]);
    const totals = buildAttendanceTotals(sumAttendanceCounts(rows));
    expect(totals.attendancePercentage).toBeNull();
    expect(totals.totalOccurrenceCount).toBe(0);
  });

  it("reports an all-cancelled range without percentages", async () => {
    const userId = await seedUser();
    const semester = await seedDatedSemester(userId);
    const subject = await createSubject(db, userId, semester.id, {
      name: "Physics",
    });

    await seedOccurrence({
      userId,
      semesterId: semester.id,
      subjectId: subject.id,
      date: "2026-07-01",
      status: "cancelled",
    });
    await seedOccurrence({
      userId,
      semesterId: semester.id,
      subjectId: subject.id,
      date: "2026-07-02",
      status: "cancelled",
    });

    const rows = await getAttendanceSummaryCounts(db, userId, semester.id, {
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
      asOf: "2026-07-31",
    });
    const totals = buildAttendanceTotals(sumAttendanceCounts(rows));

    expect(totals.totalOccurrenceCount).toBe(2);
    expect(totals.cancelledCount).toBe(2);
    expect(totals.heldCount).toBe(0);
    expect(totals.markedCount).toBe(0);
    expect(totals.attendancePercentage).toBeNull();
    expect(totals.excusedInclusivePercentage).toBeNull();
  });

  it("isolates owners and semesters", async () => {
    const first = await seedScenario();
    const secondUserId = await seedUser();
    const secondSemester = await createSemester(db, secondUserId, {
      name: "Other semester",
      academicYear: "2026-27",
      startDate: "2026-07-01",
      endDate: "2026-11-30",
    });
    const secondSubject = await createSubject(
      db,
      secondUserId,
      secondSemester.id,
      { name: "Physics" },
    );
    await seedOccurrence({
      userId: secondUserId,
      semesterId: secondSemester.id,
      subjectId: secondSubject.id,
      date: "2026-07-01",
    });

    const firstRows = await getAttendanceSummaryCounts(
      db,
      first.userId,
      first.semester.id,
      RANGE,
    );
    const secondRows = await getAttendanceSummaryCounts(
      db,
      secondUserId,
      secondSemester.id,
      RANGE,
    );
    const crossOwnerRows = await getAttendanceSummaryCounts(
      db,
      secondUserId,
      first.semester.id,
      RANGE,
    );

    expect(
      buildAttendanceTotals(sumAttendanceCounts(firstRows))
        .totalOccurrenceCount,
    ).toBe(8);
    expect(
      buildAttendanceTotals(sumAttendanceCounts(secondRows))
        .totalOccurrenceCount,
    ).toBe(1);
    expect(crossOwnerRows).toEqual([]);
  });

  it("does not leak records from another subject's occurrence", async () => {
    const { userId, semester, chemistry } = await seedScenario();

    const rows = await getAttendanceSummaryCounts(db, userId, semester.id, {
      ...RANGE,
      subjectId: chemistry.id,
    });

    expect(rows[0]?.markedCount).toBe(2);
    expect(rows[0]?.presentCount).toBe(2);

    const attendances = await db
      .select()
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.semesterId, semester.id),
          eq(schema.attendanceRecords.userId, userId),
        ),
      );
    expect(attendances).toHaveLength(6);
  });
});
