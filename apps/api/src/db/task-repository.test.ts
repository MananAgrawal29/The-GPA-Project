import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TaskOwnershipError, TaskValidationError } from "../domain/task.js";
import * as schema from "./schema.js";
import { createSemester } from "./semester-repository.js";
import { createSubject } from "./subject-repository.js";
import {
  archiveTask,
  createTask,
  getTask,
  listTasks,
  restoreTask,
  updateTask,
} from "./task-repository.js";

/**
 * These tests run the committed SQL migrations against a real PostgreSQL
 * engine (PGlite, PostgreSQL compiled to WebAssembly) in memory. The
 * database is disposable and created by the test run itself, so no
 * external server or credentials are involved.
 *
 * PGlite is single-connection, so the `SELECT ... FOR UPDATE` in
 * `updateTask` is exercised (it must be accepted by the engine and must
 * not break the merge) but real contention between two sessions cannot be
 * reproduced here. The serialization guarantee itself is therefore
 * unverified by this suite.
 */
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
  await client.exec("truncate table tasks, subjects, semesters, users cascade");
});

async function createUser(): Promise<string> {
  const id = `user_${crypto.randomUUID()}`;
  await db.insert(schema.users).values({ id });
  return id;
}

async function createSemesterFor(
  userId: string,
  name = "Semester 1",
): Promise<string> {
  const semester = await createSemester(db, userId, {
    name,
    academicYear: "2026-27",
  });
  return semester.id;
}

async function createSubjectFor(
  userId: string,
  semesterId: string,
  name = "Mathematics",
): Promise<string> {
  const subject = await createSubject(db, userId, semesterId, { name });
  return subject.id;
}

function sqlLiteral(value: string | null): string {
  return value === null ? "null" : `'${value.replace(/'/g, "''")}'`;
}

/** Inserts a row with SQL directly, bypassing every application guard. */
async function insertRawTask(
  userId: string,
  columns: Record<string, string | null>,
): Promise<void> {
  const names = ["user_id", ...Object.keys(columns)];
  const values = [
    sqlLiteral(userId),
    ...Object.values(columns).map(sqlLiteral),
  ];

  await client.exec(
    `insert into tasks (${names.join(", ")}) values (${values.join(", ")})`,
  );
}

describe("task migration", () => {
  it("creates the tasks table alongside every existing table", async () => {
    const tables = await client.query<{ table_name: string }>(
      `select table_name
         from information_schema.tables
        where table_schema = 'public'
        order by table_name`,
    );

    expect(tables.rows.map((row) => row.table_name)).toEqual([
      "attendance_record_history",
      "attendance_records",
      "class_occurrences",
      "day_exception_slots",
      "day_exceptions",
      "semesters",
      "subjects",
      "tasks",
      "timetable_slots",
      "users",
    ]);
  });

  it("creates both enums with the approved values and order", async () => {
    const enums = await client.query<{ statuses: string; priorities: string }>(
      `select enum_range(null::task_status)::text as statuses,
              enum_range(null::task_priority)::text as priorities`,
    );

    expect(enums.rows[0]?.statuses).toBe("{inbox,todo,in_progress,done}");
    expect(enums.rows[0]?.priorities).toBe("{low,normal,high,urgent}");
  });

  it("enforces ownership with composite foreign keys on restrict", async () => {
    const foreignKeys = await client.query<{
      conname: string;
      definition: string;
    }>(
      `select conname, pg_get_constraintdef(oid) as definition
         from pg_constraint
        where conrelid = 'tasks'::regclass and contype = 'f'
        order by conname`,
    );

    expect(foreignKeys.rows.map((row) => row.conname)).toEqual([
      "tasks_semester_owner_fk",
      "tasks_subject_owner_fk",
      "tasks_user_id_users_id_fk",
    ]);

    const byName = new Map(
      foreignKeys.rows.map((row) => [row.conname, row.definition]),
    );

    expect(byName.get("tasks_semester_owner_fk")).toContain(
      "(semester_id, user_id)",
    );
    expect(byName.get("tasks_semester_owner_fk")).toContain(
      "semesters(id, user_id)",
    );
    expect(byName.get("tasks_subject_owner_fk")).toContain(
      "(subject_id, semester_id, user_id)",
    );
    expect(byName.get("tasks_subject_owner_fk")).toContain(
      "subjects(id, semester_id, user_id)",
    );

    for (const definition of byName.values()) {
      expect(definition).toContain("ON DELETE RESTRICT");
    }
  });

  it("installs every check constraint the contract relies on", async () => {
    const checks = await client.query<{ conname: string }>(
      `select conname
         from pg_constraint
        where conrelid = 'tasks'::regclass and contype = 'c'
        order by conname`,
    );

    expect(checks.rows.map((row) => row.conname)).toEqual([
      "tasks_completed_at_only_when_done",
      "tasks_done_has_completed_at",
      "tasks_estimated_minutes_range",
      "tasks_notes_length",
      "tasks_notes_not_blank",
      "tasks_scheduled_time_requires_date",
      "tasks_subject_requires_semester",
      "tasks_title_length",
      "tasks_title_not_blank",
    ]);
  });

  it("creates the query indexes", async () => {
    const indexes = await client.query<{ indexname: string }>(
      `select indexname
         from pg_indexes
        where tablename = 'tasks'
        order by indexname`,
    );

    expect(indexes.rows.map((row) => row.indexname)).toEqual([
      "tasks_pkey",
      "tasks_semester_id_idx",
      "tasks_subject_id_idx",
      "tasks_user_id_created_at_idx",
      "tasks_user_id_due_date_idx",
      "tasks_user_id_status_idx",
    ]);
  });

  it("applies the migrations idempotently", async () => {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  });

  it("keeps journal timestamps strictly increasing", async () => {
    // Drizzle skips any migration whose `when` is not greater than the
    // last applied one, so a non-monotonic journal silently omits a
    // migration on an existing database instead of failing.
    const journal = JSON.parse(
      await readFile(
        new URL("../../drizzle/meta/_journal.json", import.meta.url),
        "utf8",
      ),
    ) as { entries: { idx: number; when: number }[] };

    const timestamps = journal.entries.map((entry) => entry.when);

    expect(timestamps).toEqual(
      [...timestamps].sort((left, right) => left - right),
    );
  });
});

describe("createTask", () => {
  it("accepts a title alone and applies the documented defaults", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "Buy milk" });

    expect(task).toMatchObject({
      userId,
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
    });
  });

  it("stores a full task and round-trips its calendar dates", async () => {
    const userId = await createUser();
    const semesterId = await createSemesterFor(userId);
    const subjectId = await createSubjectFor(userId, semesterId);

    const task = await createTask(db, userId, {
      title: "Read chapter 4",
      notes: "Focus on the proofs",
      status: "todo",
      priority: "high",
      dueDate: "2026-12-01",
      scheduledDate: "2026-11-30",
      scheduledTime: "09:05",
      estimatedMinutes: 90,
      semesterId,
      subjectId,
    });

    expect(task.dueDate).toBe("2026-12-01");
    expect(task.scheduledDate).toBe("2026-11-30");
    expect(task.estimatedMinutes).toBe(90);
    expect(task.semesterId).toBe(semesterId);
    expect(task.subjectId).toBe(subjectId);
  });

  it("normalizes the stored time to HH:MM for 09:05 and 23:59", async () => {
    const userId = await createUser();

    for (const time of ["09:05", "23:59"]) {
      const task = await createTask(db, userId, {
        title: `Slot ${time}`,
        scheduledDate: "2026-11-30",
        scheduledTime: time,
      });

      expect(task.scheduledTime).toBe(time);
    }

    // PostgreSQL itself still holds seconds; the contract does not.
    const stored = await client.query<{ value: string }>(
      `select scheduled_time::text as value from tasks order by title`,
    );

    expect(stored.rows.map((row) => row.value)).toEqual([
      "09:05:00",
      "23:59:00",
    ]);
  });

  it("sets completed_at when a task is created directly as done", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, {
      title: "Already finished",
      status: "done",
    });

    expect(task.completedAt).not.toBeNull();
  });

  it("leaves completed_at empty for any other status", async () => {
    const userId = await createUser();

    for (const status of ["inbox", "todo", "in_progress"] as const) {
      const task = await createTask(db, userId, {
        title: `Task ${status}`,
        status,
      });

      expect(task.completedAt).toBeNull();
    }
  });

  it("refuses a subject without its semester", async () => {
    const userId = await createUser();
    const semesterId = await createSemesterFor(userId);
    const subjectId = await createSubjectFor(userId, semesterId);

    await expect(
      createTask(db, userId, { title: "x", subjectId }),
    ).rejects.toBeInstanceOf(TaskValidationError);
  });

  it("rejects a blank title before reaching SQL", async () => {
    const userId = await createUser();

    await expect(
      createTask(db, userId, { title: "   " }),
    ).rejects.toBeInstanceOf(TaskValidationError);
  });
});

describe("ownership", () => {
  it("reports another user's task as absent everywhere", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const task = await createTask(db, owner, { title: "Private" });

    expect(await getTask(db, stranger, task.id)).toBeNull();
    expect(
      await updateTask(db, stranger, task.id, { title: "Hijacked" }),
    ).toBeNull();
    expect(await archiveTask(db, stranger, task.id)).toBeNull();
    expect(await restoreTask(db, stranger, task.id)).toBeNull();
    expect(await listTasks(db, stranger)).toEqual([]);

    const stored = await getTask(db, owner, task.id);
    expect(stored?.title).toBe("Private");
  });

  it("treats a malformed identifier as absent", async () => {
    const userId = await createUser();

    expect(await getTask(db, userId, "not-a-uuid")).toBeNull();
    expect(await updateTask(db, userId, "not-a-uuid", {})).toBeNull();
    expect(await archiveTask(db, userId, "not-a-uuid")).toBeNull();
    expect(await restoreTask(db, userId, "not-a-uuid")).toBeNull();
  });

  it("refuses a semester owned by someone else", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const strangerSemester = await createSemesterFor(stranger);

    await expect(
      createTask(db, owner, { title: "x", semesterId: strangerSemester }),
    ).rejects.toBeInstanceOf(TaskOwnershipError);
  });

  it("refuses a subject owned by someone else", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const strangerSemester = await createSemesterFor(stranger);
    const strangerSubject = await createSubjectFor(stranger, strangerSemester);

    await expect(
      createTask(db, owner, {
        title: "x",
        semesterId: strangerSemester,
        subjectId: strangerSubject,
      }),
    ).rejects.toBeInstanceOf(TaskOwnershipError);
  });

  it("refuses a subject filed under a different semester of the same owner", async () => {
    const userId = await createUser();
    const first = await createSemesterFor(userId, "Semester 1");
    const second = await createSemesterFor(userId, "Semester 2");
    const subjectInSecond = await createSubjectFor(userId, second);

    await expect(
      createTask(db, userId, {
        title: "x",
        semesterId: first,
        subjectId: subjectInSecond,
      }),
    ).rejects.toBeInstanceOf(TaskOwnershipError);
  });

  it("refuses to repoint a task at a semester owned by someone else", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const strangerSemester = await createSemesterFor(stranger);
    const task = await createTask(db, owner, { title: "x" });

    await expect(
      updateTask(db, owner, task.id, { semesterId: strangerSemester }),
    ).rejects.toBeInstanceOf(TaskOwnershipError);

    const stored = await getTask(db, owner, task.id);
    expect(stored?.semesterId).toBeNull();
  });
});

describe("updateTask", () => {
  it("merges a partial patch into the stored record", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, {
      title: "Original",
      notes: "Keep me",
      priority: "high",
      dueDate: "2026-12-01",
    });

    const updated = await updateTask(db, userId, task.id, {
      title: "Renamed",
    });

    expect(updated).toMatchObject({
      id: task.id,
      title: "Renamed",
      notes: "Keep me",
      priority: "high",
      dueDate: "2026-12-01",
      status: "inbox",
    });
  });

  it("clears an optional field with null", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, {
      title: "x",
      notes: "Clear me",
      dueDate: "2026-12-01",
    });

    const updated = await updateTask(db, userId, task.id, {
      notes: null,
      dueDate: null,
    });

    expect(updated?.notes).toBeNull();
    expect(updated?.dueDate).toBeNull();
  });

  it("judges cross-field rules on the merged record", async () => {
    const userId = await createUser();
    const semesterId = await createSemesterFor(userId);
    const subjectId = await createSubjectFor(userId, semesterId);
    const task = await createTask(db, userId, {
      title: "x",
      semesterId,
      subjectId,
    });

    await expect(
      updateTask(db, userId, task.id, { semesterId: null }),
    ).rejects.toBeInstanceOf(TaskValidationError);

    const stored = await getTask(db, userId, task.id);
    expect(stored?.semesterId).toBe(semesterId);
    expect(stored?.subjectId).toBe(subjectId);
  });

  it("uses the stored semester when a patch only sets a subject", async () => {
    const userId = await createUser();
    const semesterId = await createSemesterFor(userId);
    const subjectId = await createSubjectFor(userId, semesterId);
    const task = await createTask(db, userId, { title: "x", semesterId });

    const updated = await updateTask(db, userId, task.id, { subjectId });

    expect(updated?.subjectId).toBe(subjectId);
    expect(updated?.semesterId).toBe(semesterId);
  });

  it("writes nothing for an empty patch", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "Unchanged" });

    const updated = await updateTask(db, userId, task.id, {});

    expect(updated).toEqual(task);
  });

  it("reports a missing task as absent", async () => {
    const userId = await createUser();

    expect(await updateTask(db, userId, crypto.randomUUID(), {})).toBeNull();
  });
});

describe("completion timestamp", () => {
  it("sets it when a task moves into done", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x", status: "todo" });

    const done = await updateTask(db, userId, task.id, { status: "done" });

    expect(done?.completedAt).not.toBeNull();
  });

  it("preserves it when an already-done task is saved again", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, {
      title: "x",
      status: "done",
    });
    const firstCompletedAt = task.completedAt;

    const saved = await updateTask(db, userId, task.id, {
      status: "done",
      title: "Renamed",
    });

    expect(saved?.completedAt).toBe(firstCompletedAt);

    // A later write that does not mention the status at all also keeps it.
    const untouched = await updateTask(db, userId, task.id, {
      priority: "low",
    });

    expect(untouched?.completedAt).toBe(firstCompletedAt);
  });

  it("clears it when a task leaves done", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x", status: "done" });

    const reopened = await updateTask(db, userId, task.id, {
      status: "in_progress",
    });

    expect(reopened?.completedAt).toBeNull();
  });

  it("stays empty while a task never reaches done", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x" });

    const moved = await updateTask(db, userId, task.id, { status: "todo" });

    expect(moved?.completedAt).toBeNull();
  });

  it("is untouched by archiving and restoring", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x", status: "done" });

    const archived = await archiveTask(db, userId, task.id);
    expect(archived?.status).toBe("done");
    expect(archived?.completedAt).toBe(task.completedAt);

    const restored = await restoreTask(db, userId, task.id);
    expect(restored?.status).toBe("done");
    expect(restored?.completedAt).toBe(task.completedAt);
  });
});

describe("archiveTask and restoreTask", () => {
  it("hides an archived task from the default list", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "Hide me" });

    await archiveTask(db, userId, task.id);

    expect(await listTasks(db, userId)).toEqual([]);

    const all = await listTasks(db, userId, { includeArchived: true });
    expect(all.map((entry) => entry.id)).toEqual([task.id]);
    expect(all[0]?.archivedAt).not.toBeNull();
  });

  it("keeps the original timestamp when archived twice", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x" });

    const once = await archiveTask(db, userId, task.id);
    const twice = await archiveTask(db, userId, task.id);

    expect(twice?.archivedAt).toBe(once?.archivedAt);
    expect(twice?.updatedAt).toBe(once?.updatedAt);
  });

  it("restores back to the status it had", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, {
      title: "x",
      status: "in_progress",
    });

    await archiveTask(db, userId, task.id);
    const restored = await restoreTask(db, userId, task.id);

    expect(restored?.archivedAt).toBeNull();
    expect(restored?.status).toBe("in_progress");
    expect((await listTasks(db, userId)).map((entry) => entry.id)).toEqual([
      task.id,
    ]);
  });

  it("treats restoring a live task as a no-op", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x" });

    const restored = await restoreTask(db, userId, task.id);

    expect(restored).toEqual(task);
  });

  it("reports a task that does not exist as absent", async () => {
    const userId = await createUser();

    expect(await archiveTask(db, userId, crypto.randomUUID())).toBeNull();
    expect(await restoreTask(db, userId, crypto.randomUUID())).toBeNull();
  });
});

describe("listTasks", () => {
  it("returns newest first and includes archived only on request", async () => {
    const userId = await createUser();
    const first = await createTask(db, userId, { title: "First" });
    const second = await createTask(db, userId, { title: "Second" });
    const third = await createTask(db, userId, { title: "Third" });

    await archiveTask(db, userId, second.id);

    const visible = await listTasks(db, userId);
    expect(visible.map((task) => task.title)).toEqual(["Third", "First"]);

    const all = await listTasks(db, userId, { includeArchived: true });
    expect(all).toHaveLength(3);

    for (let index = 1; index < all.length; index += 1) {
      const previous = all[index - 1]!;
      const current = all[index]!;
      const previousKey = `${previous.createdAt}|${previous.id}`;
      const currentKey = `${current.createdAt}|${current.id}`;
      expect(previousKey >= currentKey).toBe(true);
    }

    expect([first.id, second.id, third.id]).toContain(all[0]?.id);
  });
});

describe("database constraints", () => {
  it("rejects a title made only of spaces, tabs, or newlines", async () => {
    const userId = await createUser();

    for (const title of [" ", "   ", "\t", "\n", " \t\n "]) {
      await expect(insertRawTask(userId, { title })).rejects.toThrow();
    }
  });

  it("rejects notes made only of spaces, tabs, or newlines", async () => {
    const userId = await createUser();

    for (const notes of [" ", "   ", "\t", "\n", " \t\n "]) {
      await expect(
        insertRawTask(userId, { title: "Valid title", notes }),
      ).rejects.toThrow();
    }
  });

  it("accepts notes that mix whitespace with text", async () => {
    const userId = await createUser();

    await insertRawTask(userId, { title: "Valid title", notes: "a\tb\nc" });

    const stored = await client.query<{ notes: string }>(
      "select notes from tasks",
    );
    expect(stored.rows[0]?.notes).toBe("a\tb\nc");
  });

  it("enforces the text length bounds", async () => {
    const userId = await createUser();

    await expect(
      insertRawTask(userId, { title: "a".repeat(201) }),
    ).rejects.toThrow();
    await expect(
      insertRawTask(userId, { title: "x", notes: "a".repeat(2001) }),
    ).rejects.toThrow();

    await insertRawTask(userId, { title: "a".repeat(200) });
    await insertRawTask(userId, { title: "x", notes: "a".repeat(2000) });
  });

  it("enforces the estimated minutes range", async () => {
    const userId = await createUser();

    await expect(
      insertRawTask(userId, {
        title: "x",
        estimated_minutes: "0",
      }),
    ).rejects.toThrow();
    await expect(
      insertRawTask(userId, {
        title: "y",
        estimated_minutes: "1441",
      }),
    ).rejects.toThrow();

    await insertRawTask(userId, { title: "z", estimated_minutes: "1440" });
  });

  it("requires a scheduled date for a scheduled time", async () => {
    const userId = await createUser();

    await expect(
      insertRawTask(userId, { title: "x", scheduled_time: "09:05" }),
    ).rejects.toThrow();

    await insertRawTask(userId, {
      title: "y",
      scheduled_date: "2026-11-30",
      scheduled_time: "09:05",
    });
  });

  it("requires a semester for a subject", async () => {
    const userId = await createUser();
    const semesterId = await createSemesterFor(userId);
    const subjectId = await createSubjectFor(userId, semesterId);

    await expect(
      insertRawTask(userId, {
        title: "x",
        subject_id: subjectId,
      }),
    ).rejects.toThrow();
  });

  it("requires completed_at to agree with the done status", async () => {
    const userId = await createUser();

    await expect(
      insertRawTask(userId, { title: "x", status: "done" }),
    ).rejects.toThrow();

    await expect(
      insertRawTask(userId, {
        title: "y",
        status: "todo",
        completed_at: "2026-11-28T10:00:00Z",
      }),
    ).rejects.toThrow();

    await insertRawTask(userId, {
      title: "z",
      status: "done",
      completed_at: "2026-11-28T10:00:00Z",
    });
  });

  it("refuses to delete a semester or subject a task references", async () => {
    const userId = await createUser();
    const semesterId = await createSemesterFor(userId);
    const subjectId = await createSubjectFor(userId, semesterId);
    const task = await createTask(db, userId, {
      title: "x",
      semesterId,
      subjectId,
    });

    await expect(
      client.exec(`delete from subjects where id = '${subjectId}'`),
    ).rejects.toThrow();
    await expect(
      client.exec(`delete from semesters where id = '${semesterId}'`),
    ).rejects.toThrow();

    expect(await getTask(db, userId, task.id)).not.toBeNull();
  });

  it("refuses to delete a user whose tasks exist", async () => {
    const userId = await createUser();
    const task = await createTask(db, userId, { title: "x" });

    await expect(
      client.exec(`delete from users where id = '${userId}'`),
    ).rejects.toThrow();

    expect(await getTask(db, userId, task.id)).not.toBeNull();
  });
});
