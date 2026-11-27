import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "./schema.js";
import { createSemester } from "./semester-repository.js";
import { createSubject } from "./subject-repository.js";
import { createTimetableSlot } from "./timetable-slot-repository.js";
import { generateClassOccurrences } from "./class-occurrence-repository.js";
import {
  createAttendance,
  getAttendance,
  getAttendanceById,
  updateAttendance,
  listAttendance,
  listAttendanceHistory,
  listAttendanceHistoryForOccurrence,
} from "./attendance-repository.js";
import {
  AttendanceConflictError,
  AttendanceOccurrenceNotSchedulableError,
  AttendanceOwnershipError,
  AttendanceValidationError,
} from "../domain/attendance-repository.js";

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

async function seedUser() {
  const userId = `user_${crypto.randomUUID()}`;
  await db.insert(schema.users).values({ id: userId });
  return userId;
}

async function seedScheduledOccurrence(userId: string) {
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

  const occurrences = await generateClassOccurrences(
    db,
    userId,
    semester.id,
    "2026-07-01",
    "2026-07-01",
  );

  return { semester, subject, occurrence: occurrences[0]! };
}

describe("attendance records", () => {
  it("creates attendance on a scheduled occurrence", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    expect(record.status).toBe("present");
    expect(record.note).toBe("On time");
    expect(record.markedAt).toBeTruthy();
    expect(record.createdAt).toBeTruthy();
    expect(record.updatedAt).toBeTruthy();
  });

  it("duplicate create returns conflict", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await createAttendance(db, userId, semester.id, occurrence.id, {
      occurrenceId: occurrence.id,
      status: "present",
      note: null,
    });

    await expect(
      createAttendance(db, userId, semester.id, occurrence.id, {
        occurrenceId: occurrence.id,
        status: "absent",
        note: null,
      }),
    ).rejects.toBeInstanceOf(AttendanceConflictError);
  });

  it("rejects attendance on a cancelled occurrence", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    // Cancel the occurrence directly.
    await db
      .update(schema.classOccurrences)
      .set({ status: "cancelled" })
      .where(eq(schema.classOccurrences.id, occurrence.id));

    await expect(
      createAttendance(db, userId, semester.id, occurrence.id, {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      }),
    ).rejects.toBeInstanceOf(AttendanceOccurrenceNotSchedulableError);
  });

  it("rejects foreign/missing occurrence", async () => {
    const userId = await seedUser();
    const { semester } = await seedScheduledOccurrence(userId);

    await expect(
      createAttendance(
        db,
        userId,
        semester.id,
        "00000000-0000-0000-0000-000000000000",
        {
          occurrenceId: "00000000-0000-0000-0000-000000000000",
          status: "present",
          note: null,
        },
      ),
    ).rejects.toBeInstanceOf(AttendanceOwnershipError);
  });

  it("keeps attendance isolated by user", async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    const { semester: semA, occurrence: occA } =
      await seedScheduledOccurrence(userA);
    const { semester: semB } = await seedScheduledOccurrence(userB);

    await createAttendance(db, userA, semA.id, occA.id, {
      occurrenceId: occA.id,
      status: "present",
      note: null,
    });

    // userB cannot see userA's record
    const bRecord = await getAttendance(db, userB, semB.id, occA.id);
    expect(bRecord).toBeNull();

    const bList = await listAttendance(db, userB, semB.id);
    expect(bList).toHaveLength(0);
  });

  it("getAttendance and getAttendanceById work", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "absent",
        note: "Sick",
      },
    );

    const byOcc = await getAttendance(db, userId, semester.id, occurrence.id);
    expect(byOcc?.id).toBe(record.id);

    const byId = await getAttendanceById(db, userId, semester.id, record.id);
    expect(byId?.id).toBe(record.id);

    const foreign = await getAttendanceById(
      db,
      userId,
      semester.id,
      "00000000-0000-0000-0000-000000000000",
    );
    expect(foreign).toBeNull();
  });

  it("update changes status/note/updated_at but not marked_at", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    const updated = await updateAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      { status: "excused", note: "Late excuse" },
    );

    expect(updated.status).toBe("excused");
    expect(updated.note).toBe("Late excuse");
    expect(updated.markedAt).toBe(record.markedAt);
    expect(updated.updatedAt).not.toBe(record.updatedAt);
  });

  it("empty/no-op patch creates no history", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await createAttendance(db, userId, semester.id, occurrence.id, {
      occurrenceId: occurrence.id,
      status: "present",
      note: "On time",
    });

    const historyBefore = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      (await getAttendance(db, userId, semester.id, occurrence.id))!.id,
    );

    const updated = await updateAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {},
    );

    const historyAfter = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      updated.id,
    );

    expect(historyAfter).toHaveLength(historyBefore.length);
  });

  it("no-op values patch creates no history", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    const historyBefore = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );

    const updated = await updateAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      { status: "present", note: "On time" },
    );

    const historyAfter = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      updated.id,
    );

    expect(historyAfter).toHaveLength(historyBefore.length);
  });

  it("lists attendance scoped to semester", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await createAttendance(db, userId, semester.id, occurrence.id, {
      occurrenceId: occurrence.id,
      status: "present",
      note: null,
    });

    const list = await listAttendance(db, userId, semester.id);
    expect(list).toHaveLength(1);

    const otherSem = await createSemester(db, userId, {
      name: "Other",
      academicYear: "2027-28",
    });
    const otherList = await listAttendance(db, userId, otherSem.id);
    expect(otherList).toHaveLength(0);
  });

  it("rejects invalid status via domain validation", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await expect(
      createAttendance(db, userId, semester.id, occurrence.id, {
        occurrenceId: occurrence.id,
        status: "pending" as never,
        note: null,
      }),
    ).rejects.toBeInstanceOf(AttendanceValidationError);
  });
});

describe("attendance history", () => {
  it("initial create generates exactly one history entry with null previous", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    const history = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );

    expect(history).toHaveLength(1);
    expect(history[0]!.previousStatus).toBeNull();
    expect(history[0]!.previousNote).toBeNull();
    expect(history[0]!.newStatus).toBe("present");
    expect(history[0]!.newNote).toBe("On time");
    expect(history[0]!.userId).toBe(userId);
    expect(history[0]!.actorUserId).toBe(userId);
    expect(history[0]!.changedAt).toBeTruthy();
  });

  it("update generates previous -> new history", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    await updateAttendance(db, userId, semester.id, occurrence.id, {
      status: "absent",
      note: "Sick",
    });

    const history = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );

    expect(history).toHaveLength(2);
    const second = history[1]!;
    expect(second.previousStatus).toBe("present");
    expect(second.previousNote).toBe("On time");
    expect(second.newStatus).toBe("absent");
    expect(second.newNote).toBe("Sick");
  });

  it("multiple updates create multiple entries in deterministic order", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      },
    );

    await updateAttendance(db, userId, semester.id, occurrence.id, {
      status: "absent",
    });
    await updateAttendance(db, userId, semester.id, occurrence.id, {
      status: "excused",
    });

    const history = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );

    expect(history).toHaveLength(3);
    // changed_at ASC, id ASC
    for (let i = 1; i < history.length; i++) {
      const prev = history[i - 1]!;
      const curr = history[i]!;
      if (prev.changedAt === curr.changedAt) {
        expect(prev.id < curr.id).toBe(true);
      } else {
        expect(prev.changedAt <= curr.changedAt).toBe(true);
      }
    }
  });

  it("foreign attendance history is not disclosed", async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    const { semester: semA, occurrence: occA } =
      await seedScheduledOccurrence(userA);

    const record = await createAttendance(db, userA, semA.id, occA.id, {
      occurrenceId: occA.id,
      status: "present",
      note: null,
    });

    const bHistory = await listAttendanceHistory(db, userB, semA.id, record.id);
    expect(bHistory).toHaveLength(0);
  });

  it("trigger rejects direct SQL UPDATE", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      },
    );

    const history = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );
    const historyId = history[0]!.id;

    await expect(
      db.execute(
        sql`UPDATE attendance_record_history SET new_status = 'absent' WHERE id = ${historyId}`,
      ),
    ).rejects.toThrow();
  });

  it("trigger rejects direct SQL DELETE", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      },
    );

    const history = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );
    const historyId = history[0]!.id;

    await expect(
      db.execute(
        sql`DELETE FROM attendance_record_history WHERE id = ${historyId}`,
      ),
    ).rejects.toThrow();
  });

  it("history FK prevents attendance record deletion", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      },
    );

    await expect(
      db.execute(sql`DELETE FROM attendance_records WHERE id = ${record.id}`),
    ).rejects.toThrow();
  });
});

describe("direct SQL constraint rejection", () => {
  it("CHECK rejects invalid note length", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const longNote = "a".repeat(201);
    await expect(
      db.execute(
        sql`INSERT INTO attendance_records (occurrence_id, semester_id, user_id, status, note)
            VALUES (${occurrence.id}, ${semester.id}, ${userId}, 'present', ${longNote})`,
      ),
    ).rejects.toThrow();
  });

  it("unique rejects duplicate occurrence", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await createAttendance(db, userId, semester.id, occurrence.id, {
      occurrenceId: occurrence.id,
      status: "present",
      note: null,
    });

    await expect(
      db.execute(
        sql`INSERT INTO attendance_records (occurrence_id, semester_id, user_id, status)
            VALUES (${occurrence.id}, ${semester.id}, ${userId}, 'absent')`,
      ),
    ).rejects.toThrow();
  });

  it("composite FK rejects mismatched owner", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const otherUser = `user_${crypto.randomUUID()}`;
    await db.insert(schema.users).values({ id: otherUser });

    await expect(
      db.execute(
        sql`INSERT INTO attendance_records (occurrence_id, semester_id, user_id, status)
            VALUES (${occurrence.id}, ${semester.id}, ${otherUser}, 'present')`,
      ),
    ).rejects.toThrow();
  });

  it("history composite FK rejects invalid reference", async () => {
    await expect(
      db.execute(
        sql`INSERT INTO attendance_record_history
            (attendance_record_id, semester_id, user_id, actor_user_id, new_status)
            VALUES (gen_random_uuid(), gen_random_uuid(), 'nope', 'nope2', 'present')`,
      ),
    ).rejects.toThrow();
  });

  it("history actor FK rejects unknown actor", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      },
    );

    await expect(
      db.execute(
        sql`INSERT INTO attendance_record_history
            (attendance_record_id, semester_id, user_id, actor_user_id, new_status)
            VALUES (${record.id}, ${semester.id}, ${userId}, 'unknown-actor', 'absent')`,
      ),
    ).rejects.toThrow();
  });
});

describe("attendance date filters", () => {
  async function seedMultiDate(userId: string) {
    const semester = await createSemester(db, userId, {
      name: "Semester MD",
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

    const occurrences = await generateClassOccurrences(
      db,
      userId,
      semester.id,
      "2026-07-01",
      "2026-07-31",
    );

    // mark attendance on each occurrence with a distinct note
    for (const occ of occurrences) {
      await createAttendance(db, userId, semester.id, occ.id, {
        occurrenceId: occ.id,
        status: "present",
        note: occ.date,
      });
    }

    return { semester, occurrences };
  }

  it("fromDate alone filters inclusively", async () => {
    const userId = await seedUser();
    const { semester, occurrences } = await seedMultiDate(userId);

    const filtered = await listAttendance(db, userId, semester.id, {
      fromDate: "2026-07-15",
    });

    for (const r of filtered) {
      expect(r.note! >= "2026-07-15").toBe(true);
    }
    expect(filtered.length).toBe(
      occurrences.filter((o) => o.date >= "2026-07-15").length,
    );
  });

  it("toDate alone filters inclusively", async () => {
    const userId = await seedUser();
    const { semester, occurrences } = await seedMultiDate(userId);

    const filtered = await listAttendance(db, userId, semester.id, {
      toDate: "2026-07-15",
    });

    for (const r of filtered) {
      expect(r.note! <= "2026-07-15").toBe(true);
    }
    expect(filtered.length).toBe(
      occurrences.filter((o) => o.date <= "2026-07-15").length,
    );
  });

  it("both filters together", async () => {
    const userId = await seedUser();
    const { semester } = await seedMultiDate(userId);

    const filtered = await listAttendance(db, userId, semester.id, {
      fromDate: "2026-07-08",
      toDate: "2026-07-22",
    });

    for (const r of filtered) {
      expect(r.note! >= "2026-07-08").toBe(true);
      expect(r.note! <= "2026-07-22").toBe(true);
    }
  });

  it("exact inclusive boundaries", async () => {
    const userId = await seedUser();
    const { semester } = await seedMultiDate(userId);

    const onBoundary = await listAttendance(db, userId, semester.id, {
      fromDate: "2026-07-08",
      toDate: "2026-07-08",
    });

    expect(onBoundary).toHaveLength(1);
    expect(onBoundary[0]!.note).toBe("2026-07-08");
  });

  it("owner isolation", async () => {
    const userA = await seedUser();
    const userB = await seedUser();

    const { semester: semA } = await seedMultiDate(userA);
    await seedMultiDate(userB);

    const aFiltered = await listAttendance(db, userA, semA.id, {
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
    });

    // userB cannot see userA's filtered results
    const bFiltered = await listAttendance(db, userB, semA.id, {
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
    });
    expect(bFiltered).toHaveLength(0);
    expect(aFiltered.length).toBeGreaterThan(0);
  });

  it("semester isolation", async () => {
    const userId = await seedUser();
    await seedMultiDate(userId);

    const otherSem = await createSemester(db, userId, {
      name: "Other",
      academicYear: "2027-28",
    });

    const filtered = await listAttendance(db, userId, otherSem.id, {
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
    });
    expect(filtered).toHaveLength(0);
  });
});

describe("transactional rollback and concurrency", () => {
  it("rolls back record creation when history insert fails", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const beforeRecords = (await db.select().from(schema.attendanceRecords))
      .length;
    const beforeHistory = (
      await db.select().from(schema.attendanceRecordHistory)
    ).length;

    try {
      await db.execute(
        sql`CREATE OR REPLACE FUNCTION force_history_insert_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced history failure'; END; $$ LANGUAGE plpgsql;`,
      );
      await db.execute(
        sql`CREATE TRIGGER force_history_insert_fail_trg BEFORE INSERT ON attendance_record_history FOR EACH ROW EXECUTE FUNCTION force_history_insert_fail();`,
      );

      await expect(
        createAttendance(db, userId, semester.id, occurrence.id, {
          occurrenceId: occurrence.id,
          status: "present",
          note: null,
        }),
      ).rejects.toThrow();

      const afterRecords = (await db.select().from(schema.attendanceRecords))
        .length;
      const afterHistory = (
        await db.select().from(schema.attendanceRecordHistory)
      ).length;
      expect(afterRecords).toBe(beforeRecords);
      expect(afterHistory).toBe(beforeHistory);
    } finally {
      await db.execute(
        sql`DROP TRIGGER IF EXISTS force_history_insert_fail_trg ON attendance_record_history;`,
      );
      await db.execute(
        sql`DROP FUNCTION IF EXISTS force_history_insert_fail();`,
      );
    }
  });

  it("rolls back attendance update when history insert fails", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    const beforeHistory = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );
    const beforeCount = beforeHistory.length;

    try {
      await db.execute(
        sql`CREATE OR REPLACE FUNCTION force_history_insert_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced history failure'; END; $$ LANGUAGE plpgsql;`,
      );
      await db.execute(
        sql`CREATE TRIGGER force_history_insert_fail_trg BEFORE INSERT ON attendance_record_history FOR EACH ROW EXECUTE FUNCTION force_history_insert_fail();`,
      );

      await expect(
        updateAttendance(db, userId, semester.id, occurrence.id, {
          status: "absent",
          note: "Sick",
        }),
      ).rejects.toThrow();

      const after = await getAttendance(db, userId, semester.id, occurrence.id);
      expect(after!.status).toBe("present");
      expect(after!.note).toBe("On time");
      expect(after!.updatedAt).toBe(record.updatedAt);

      const afterHistory = await listAttendanceHistory(
        db,
        userId,
        semester.id,
        record.id,
      );
      expect(afterHistory.length).toBe(beforeCount);
    } finally {
      await db.execute(
        sql`DROP TRIGGER IF EXISTS force_history_insert_fail_trg ON attendance_record_history;`,
      );
      await db.execute(
        sql`DROP FUNCTION IF EXISTS force_history_insert_fail();`,
      );
    }
  });

  it("concurrent duplicate creation yields one success and one conflict", async () => {
    // PGlite is single-connection; this exercises the unique-constraint
    // backstop and conflict mapping, not real multi-connection contention.
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const input = {
      occurrenceId: occurrence.id,
      status: "present" as const,
      note: null,
    };

    const results = await Promise.allSettled([
      createAttendance(db, userId, semester.id, occurrence.id, input),
      createAttendance(db, userId, semester.id, occurrence.id, input),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      AttendanceConflictError,
    );

    const records = await db
      .select()
      .from(schema.attendanceRecords)
      .where(eq(schema.attendanceRecords.occurrenceId, occurrence.id));
    expect(records).toHaveLength(1);

    const history = await db
      .select()
      .from(schema.attendanceRecordHistory)
      .where(
        eq(schema.attendanceRecordHistory.attendanceRecordId, records[0]!.id),
      );
    expect(history).toHaveLength(1);
  });
});

describe("marked_at trigger", () => {
  it("rejects direct SQL changes to marked_at", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: null,
      },
    );

    await expect(
      db.execute(
        sql`UPDATE attendance_records SET marked_at = now() WHERE id = ${record.id}`,
      ),
    ).rejects.toThrow();

    const after = await getAttendanceById(db, userId, semester.id, record.id);
    expect(after!.markedAt).toBe(record.markedAt);

    // normal status/note update still works with the trigger enabled
    const updated = await updateAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      { status: "absent", note: "changed" },
    );
    expect(updated.status).toBe("absent");
    expect(updated.note).toBe("changed");
  });
});

describe("attendance history for an occurrence", () => {
  it("returns null for a foreign semester", async () => {
    const userA = await seedUser();
    const userB = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userA);

    await createAttendance(db, userA, semester.id, occurrence.id, {
      occurrenceId: occurrence.id,
      status: "present",
      note: null,
    });

    const history = await listAttendanceHistoryForOccurrence(
      db,
      userB,
      semester.id,
      occurrence.id,
    );

    expect(history).toBeNull();
  });

  it("returns null for an unknown occurrence", async () => {
    const userId = await seedUser();
    const { semester } = await seedScheduledOccurrence(userId);

    const history = await listAttendanceHistoryForOccurrence(
      db,
      userId,
      semester.id,
      "00000000-0000-0000-0000-000000000000",
    );

    expect(history).toBeNull();
  });

  it("returns null for an occurrence in another semester", async () => {
    const userId = await seedUser();
    const first = await seedScheduledOccurrence(userId);
    const second = await seedScheduledOccurrence(userId);

    const history = await listAttendanceHistoryForOccurrence(
      db,
      userId,
      first.semester.id,
      second.occurrence.id,
    );

    expect(history).toBeNull();
  });

  it("returns null for invalid ids", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await expect(
      listAttendanceHistoryForOccurrence(
        db,
        userId,
        "not-a-uuid",
        occurrence.id,
      ),
    ).resolves.toBeNull();
    await expect(
      listAttendanceHistoryForOccurrence(db, userId, semester.id, "not-a-uuid"),
    ).resolves.toBeNull();
  });

  it("returns an empty list for an owned but unmarked occurrence", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const history = await listAttendanceHistoryForOccurrence(
      db,
      userId,
      semester.id,
      occurrence.id,
    );

    expect(history).toEqual([]);
  });

  it("returns the initial mark entry", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      {
        occurrenceId: occurrence.id,
        status: "present",
        note: "On time",
      },
    );

    const history = await listAttendanceHistoryForOccurrence(
      db,
      userId,
      semester.id,
      occurrence.id,
    );

    expect(history).toHaveLength(1);
    expect(history![0]!.attendanceRecordId).toBe(record.id);
    expect(history![0]!.previousStatus).toBeNull();
    expect(history![0]!.previousNote).toBeNull();
    expect(history![0]!.newStatus).toBe("present");
    expect(history![0]!.newNote).toBe("On time");
  });

  it("matches the record-id query for the same record", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    const record = await createAttendance(
      db,
      userId,
      semester.id,
      occurrence.id,
      { occurrenceId: occurrence.id, status: "present", note: null },
    );

    await updateAttendance(db, userId, semester.id, occurrence.id, {
      status: "absent",
    });

    const byOccurrence = await listAttendanceHistoryForOccurrence(
      db,
      userId,
      semester.id,
      occurrence.id,
    );
    const byRecord = await listAttendanceHistory(
      db,
      userId,
      semester.id,
      record.id,
    );

    expect(byOccurrence).toEqual(byRecord);
  });

  it("returns exact chronological transitions", async () => {
    const userId = await seedUser();
    const { semester, occurrence } = await seedScheduledOccurrence(userId);

    await createAttendance(db, userId, semester.id, occurrence.id, {
      occurrenceId: occurrence.id,
      status: "present",
      note: "On time",
    });
    await updateAttendance(db, userId, semester.id, occurrence.id, {
      status: "excused",
      note: "Doctor",
    });
    await updateAttendance(db, userId, semester.id, occurrence.id, {
      status: "absent",
      note: "Forgot",
    });
    await updateAttendance(db, userId, semester.id, occurrence.id, {
      note: null,
    });

    const history = await listAttendanceHistoryForOccurrence(
      db,
      userId,
      semester.id,
      occurrence.id,
    );

    expect(
      history!.map((entry) => [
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

    for (let i = 1; i < history!.length; i++) {
      const previous = history![i - 1]!;
      const current = history![i]!;
      if (previous.changedAt === current.changedAt) {
        expect(previous.id < current.id).toBe(true);
      } else {
        expect(previous.changedAt < current.changedAt).toBe(true);
      }
    }
  });
});
