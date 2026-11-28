import { z } from "zod";

/**
 * Task workflow position.
 *
 * Archiving is not a status: `archived_at` is orthogonal, so an archived
 * task keeps the position it had and can be restored without guessing
 * what it used to be (D039).
 */
export const TASK_STATUSES = ["inbox", "todo", "in_progress", "done"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const taskStatusSchema = z.enum(TASK_STATUSES);

/** How much a task matters. Unrelated to urgency by date. */
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;

export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const taskPrioritySchema = z.enum(TASK_PRIORITIES);

/**
 * A 24-hour wall-clock time with no date and no time zone (D034, D039).
 *
 * PostgreSQL stores `time` as `HH:MM:SS` and returns it that way, so the
 * repository normalizes it back to `HH:MM` before returning a task
 * (see `normalizeScheduledTime`).
 */
export const scheduledTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 09:05.");

const titleSchema = z
  .string()
  .trim()
  .min(1, "Title is required.")
  .max(200, "Title must be 200 characters or fewer.");

const notesSchema = z
  .string()
  .trim()
  .min(1, "Notes cannot be blank.")
  .max(2000, "Notes must be 2,000 characters or fewer.");

const calendarDateSchema = z.iso.date();

const estimatedMinutesSchema = z
  .number()
  .int("Estimated minutes must be a whole number.")
  .min(1, "Estimated minutes must be at least 1.")
  .max(1440, "Estimated minutes cannot exceed 1,440 (24 hours).");

/**
 * Fields a user can set on a task.
 *
 * Dates are calendar dates as `YYYY-MM-DD`, never instants (D024): the
 * server must not decide which day the user meant.
 */
export const taskFieldsSchema = z.object({
  title: titleSchema,
  notes: notesSchema.nullable().default(null),
  status: taskStatusSchema.default("inbox"),
  priority: taskPrioritySchema.default("normal"),
  dueDate: calendarDateSchema.nullable().default(null),
  scheduledDate: calendarDateSchema.nullable().default(null),
  scheduledTime: scheduledTimeSchema.nullable().default(null),
  estimatedMinutes: estimatedMinutesSchema.nullable().default(null),
  semesterId: z.uuid().nullable().default(null),
  subjectId: z.uuid().nullable().default(null),
});

export type TaskFields = z.infer<typeof taskFieldsSchema>;

/** One invariant violation, addressable to the field that caused it. */
export interface TaskInvariantIssue {
  readonly path: "scheduledTime" | "subjectId";
  readonly message: string;
}

/**
 * Rules that span more than one field.
 *
 * Kept as a plain function so the API (validating a create payload or a
 * merged patch) and the browser apply exactly the same rules. The
 * database repeats both as `CHECK` constraints, so a record cannot reach
 * these states through any path.
 */
export function taskInvariantIssues(
  fields: Pick<TaskFields, "scheduledDate" | "scheduledTime" | "semesterId"> &
    Partial<Pick<TaskFields, "subjectId">>,
): TaskInvariantIssue[] {
  const issues: TaskInvariantIssue[] = [];

  if (fields.scheduledTime !== null && fields.scheduledDate === null) {
    issues.push({
      path: "scheduledTime",
      message: "A scheduled time needs a scheduled date.",
    });
  }

  if (
    fields.subjectId !== undefined &&
    fields.subjectId !== null &&
    fields.semesterId === null
  ) {
    issues.push({
      path: "subjectId",
      message: "A task filed under a subject also needs its semester.",
    });
  }

  return issues;
}

function addInvariantIssues(
  fields: TaskFields,
  context: z.RefinementCtx,
): void {
  for (const issue of taskInvariantIssues(fields)) {
    context.addIssue({
      code: "custom",
      path: [issue.path],
      message: issue.message,
    });
  }
}

/** Payload accepted when creating a task. A title alone is valid. */
export const createTaskInputSchema =
  taskFieldsSchema.superRefine(addInvariantIssues);

export type CreateTaskInput = z.infer<typeof createTaskInputSchema>;

/**
 * Payload accepted when editing a task.
 *
 * Written out rather than derived with `.partial()` so an empty patch
 * changes nothing instead of applying field defaults. Cross-field rules
 * cannot run on a patch alone, so the caller merges first and then
 * validates the merged record with `taskInvariantIssues`.
 */
export const taskPatchSchema = z.object({
  title: titleSchema.optional(),
  notes: notesSchema.nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  dueDate: calendarDateSchema.nullable().optional(),
  scheduledDate: calendarDateSchema.nullable().optional(),
  scheduledTime: scheduledTimeSchema.nullable().optional(),
  estimatedMinutes: estimatedMinutesSchema.nullable().optional(),
  semesterId: z.uuid().nullable().optional(),
  subjectId: z.uuid().nullable().optional(),
});

export type TaskPatch = z.infer<typeof taskPatchSchema>;

/** Identifier format for a task, validated before it reaches SQL. */
export const taskIdSchema = z.uuid();

/** A task as stored and returned by the API. */
export const taskSchema = taskFieldsSchema.extend({
  id: taskIdSchema,
  userId: z.string().min(1),
  /** Set the first moment the task became `done`; cleared on reopening. */
  completedAt: z.iso.datetime().nullable(),
  /** Archiving is orthogonal to status (D039). */
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type Task = z.infer<typeof taskSchema>;

/**
 * Applies a validated patch to the stored fields.
 *
 * `null` clears an optional field and must not fall back to the stored
 * value, so nullable fields are compared against `undefined` rather than
 * coalesced.
 */
export function mergeTaskFields(
  current: TaskFields,
  patch: TaskPatch,
): TaskFields {
  return {
    title: patch.title ?? current.title,
    notes: patch.notes === undefined ? current.notes : patch.notes,
    status: patch.status ?? current.status,
    priority: patch.priority ?? current.priority,
    dueDate: patch.dueDate === undefined ? current.dueDate : patch.dueDate,
    scheduledDate:
      patch.scheduledDate === undefined
        ? current.scheduledDate
        : patch.scheduledDate,
    scheduledTime:
      patch.scheduledTime === undefined
        ? current.scheduledTime
        : patch.scheduledTime,
    estimatedMinutes:
      patch.estimatedMinutes === undefined
        ? current.estimatedMinutes
        : patch.estimatedMinutes,
    semesterId:
      patch.semesterId === undefined ? current.semesterId : patch.semesterId,
    subjectId:
      patch.subjectId === undefined ? current.subjectId : patch.subjectId,
  };
}

/**
 * The one rule for `completed_at` (D039).
 *
 * It is `null` whenever the task is not `done`, and it is set the first
 * moment the task becomes `done`. Re-saving an already-done task
 * therefore preserves the original timestamp instead of refreshing it,
 * and reopening clears it. Archiving never calls this, because it does
 * not change `status`.
 *
 * Generic over the timestamp representation so the repository can use
 * `Date`, while callers holding the JSON contract use ISO strings.
 */
export function resolveCompletedAt<T>(
  current: { readonly status: TaskStatus; readonly completedAt: T | null },
  nextStatus: TaskStatus,
  now: T,
): T | null {
  if (nextStatus !== "done") {
    return null;
  }

  return current.completedAt ?? now;
}

/**
 * Normalizes a stored PostgreSQL `time` to `HH:MM`.
 *
 * The column always returns `HH:MM:SS`, but the contract is `HH:MM`
 * (D039), so the seconds are dropped explicitly rather than relying on
 * every consumer to slice the string. An unrecognizable value is a
 * programming error, not user input.
 */
export function normalizeScheduledTime(value: string): string {
  const isStoredTime =
    /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(value);

  if (!isStoredTime) {
    throw new Error(`Stored scheduled time is not a valid time: ${value}`);
  }

  return value.slice(0, 5);
}
