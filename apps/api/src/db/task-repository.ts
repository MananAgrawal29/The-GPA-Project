import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import {
  mergeTaskFields,
  normalizeScheduledTime,
  resolveCompletedAt,
  taskIdSchema,
  type Task,
  type TaskFields,
} from "@gpa/shared";
import type { Database } from "./client.js";
import {
  TaskOwnershipError,
  assertTaskInvariants,
  parseTaskCreateInput,
  parseTaskPatch,
} from "../domain/task.js";
import { FOREIGN_KEY_VIOLATION, isConstraintViolation } from "./errors.js";
import { tasks, type TaskRow } from "./schema.js";

const TASK_SEMESTER_OWNER_CONSTRAINT = "tasks_semester_owner_fk";
const TASK_SUBJECT_OWNER_CONSTRAINT = "tasks_subject_owner_fk";

/**
 * Task data access.
 *
 * Every query filters by `userId` in SQL, not after the fact, so another
 * user's task is reported as absent rather than read or modified. The
 * owner id always comes from a verified session, never from the payload.
 *
 * A task is the only owned record with no parent row, so there is nothing
 * to lock before it: `updateTask` locks the task row itself.
 */

/**
 * True when the identifier can name a task at all.
 *
 * A malformed UUID would otherwise reach PostgreSQL and raise a syntax
 * error; treating it as absent keeps the data layer's "foreign rows read
 * as absent" behavior consistent for unparsable ids too.
 */
function canNameTask(taskId: string): boolean {
  return taskIdSchema.safeParse(taskId).success;
}

/**
 * Normalizes PostgreSQL's `HH:MM:SS` back to the `HH:MM` contract.
 *
 * The seconds are dropped here rather than in every consumer, so a
 * returned task always carries the shape the shared schema describes
 * (D039).
 */
function toFields(row: TaskRow): TaskFields {
  return {
    title: row.title,
    notes: row.notes ?? null,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate ?? null,
    scheduledDate: row.scheduledDate ?? null,
    scheduledTime:
      row.scheduledTime === null
        ? null
        : normalizeScheduledTime(row.scheduledTime),
    estimatedMinutes: row.estimatedMinutes ?? null,
    semesterId: row.semesterId ?? null,
    subjectId: row.subjectId ?? null,
  };
}

function toTask(row: TaskRow): Task {
  return {
    ...toFields(row),
    id: row.id,
    userId: row.userId,
    completedAt: row.completedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** True when every user-settable field already holds the requested value. */
function sameFields(left: TaskFields, right: TaskFields): boolean {
  return (
    left.title === right.title &&
    left.notes === right.notes &&
    left.status === right.status &&
    left.priority === right.priority &&
    left.dueDate === right.dueDate &&
    left.scheduledDate === right.scheduledDate &&
    left.scheduledTime === right.scheduledTime &&
    left.estimatedMinutes === right.estimatedMinutes &&
    left.semesterId === right.semesterId &&
    left.subjectId === right.subjectId
  );
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }

  return left.getTime() === right.getTime();
}

/**
 * The composite foreign keys are the ownership guarantee: a semester, or a
 * subject within its semester, that does not exist or belongs to someone
 * else is rejected by the database and reported as an ownership error.
 */
function rethrowOwnership(error: unknown): never {
  if (
    isConstraintViolation(
      error,
      FOREIGN_KEY_VIOLATION,
      TASK_SEMESTER_OWNER_CONSTRAINT,
    ) ||
    isConstraintViolation(
      error,
      FOREIGN_KEY_VIOLATION,
      TASK_SUBJECT_OWNER_CONSTRAINT,
    )
  ) {
    throw new TaskOwnershipError();
  }

  throw error;
}

/** Creates a task owned by `userId`. A title alone is valid. */
export async function createTask(
  db: Database,
  userId: string,
  input: unknown,
): Promise<Task> {
  const fields = parseTaskCreateInput(input);

  // Creating directly as `done` is a transition into `done` from nothing,
  // so the same rule applies and the timestamp is set now (D039).
  const completedAt = resolveCompletedAt(
    { status: fields.status, completedAt: null },
    fields.status,
    new Date(),
  );

  try {
    const [row] = await db
      .insert(tasks)
      .values({ userId, ...fields, completedAt })
      .returning();

    if (row === undefined) {
      throw new Error("Task insert returned no row");
    }

    return toTask(row);
  } catch (error) {
    rethrowOwnership(error);
  }
}

/** Returns the task only when it belongs to `userId`. */
export async function getTask(
  db: Database,
  userId: string,
  taskId: string,
): Promise<Task | null> {
  if (!canNameTask(taskId)) {
    return null;
  }

  const [row] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
    .limit(1);

  return row === undefined ? null : toTask(row);
}

/** Lists the owner's tasks, newest first, hiding archived ones by default. */
export async function listTasks(
  db: Database,
  userId: string,
  options: { readonly includeArchived?: boolean } = {},
): Promise<Task[]> {
  const conditions = [eq(tasks.userId, userId)];

  if (options.includeArchived !== true) {
    conditions.push(isNull(tasks.archivedAt));
  }

  const rows = await db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(desc(tasks.createdAt), desc(tasks.id));

  return rows.map(toTask);
}

/**
 * Applies a partial edit.
 *
 * The read, merge, validation, and write all happen inside one
 * transaction that locks the task row with `SELECT ... FOR UPDATE`. Two
 * concurrent patches then cannot both merge against the same stale row,
 * which is what would otherwise let the later write silently resurrect an
 * older value for a field the other patch had changed.
 *
 * A task owned by someone else is treated as absent and never modified,
 * and neither is an empty patch written: an edit that changes nothing
 * leaves `updated_at` alone, matching the no-op rule used by attendance.
 */
export async function updateTask(
  db: Database,
  userId: string,
  taskId: string,
  patch: unknown,
): Promise<Task | null> {
  if (!canNameTask(taskId)) {
    return null;
  }

  const parsed = parseTaskPatch(patch);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
      .for("update")
      .limit(1);

    if (row === undefined) {
      return null;
    }

    const current = toFields(row);
    const merged = mergeTaskFields(current, parsed);

    // Cross-field rules can only be judged on the merged record.
    assertTaskInvariants(merged);

    const completedAt = resolveCompletedAt(
      { status: current.status, completedAt: row.completedAt },
      merged.status,
      new Date(),
    );

    if (
      sameFields(current, merged) &&
      sameInstant(completedAt, row.completedAt)
    ) {
      return toTask(row);
    }

    try {
      const [updated] = await tx
        .update(tasks)
        .set({ ...merged, completedAt, updatedAt: new Date() })
        .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
        .returning();

      if (updated === undefined) {
        return null;
      }

      return toTask(updated);
    } catch (error) {
      rethrowOwnership(error);
    }
  });
}

/**
 * Hides a task without deleting it (D035, D039).
 *
 * The write is guarded by `archived_at is null`, so archiving twice keeps
 * the original timestamp and does not touch `updated_at`. When the guard
 * matches nothing, the current row is read and returned instead, which
 * makes the call idempotent. `status` and `completed_at` are untouched.
 */
export async function archiveTask(
  db: Database,
  userId: string,
  taskId: string,
): Promise<Task | null> {
  if (!canNameTask(taskId)) {
    return null;
  }

  const [row] = await db
    .update(tasks)
    .set({ archivedAt: new Date() })
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.userId, userId),
        isNull(tasks.archivedAt),
      ),
    )
    .returning();

  return row === undefined ? getTask(db, userId, taskId) : toTask(row);
}

/**
 * Returns an archived task to the list, keeping the status it had.
 *
 * Guarded by `archived_at is not null` for the same reason as
 * `archiveTask`: restoring a live task is a no-op, not a write.
 */
export async function restoreTask(
  db: Database,
  userId: string,
  taskId: string,
): Promise<Task | null> {
  if (!canNameTask(taskId)) {
    return null;
  }

  const [row] = await db
    .update(tasks)
    .set({ archivedAt: null })
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.userId, userId),
        isNotNull(tasks.archivedAt),
      ),
    )
    .returning();

  return row === undefined ? getTask(db, userId, taskId) : toTask(row);
}
