import {
  createTaskInputSchema,
  taskInvariantIssues,
  taskPatchSchema,
  type CreateTaskInput,
  type Task,
  type TaskFields,
  type TaskPatch,
} from "@gpa/shared";

export type { CreateTaskInput, Task, TaskFields, TaskPatch };

/** A rejected task payload, addressable to the field that caused it. */
export interface TaskFieldIssue {
  readonly path: string;
  readonly message: string;
}

/**
 * The linked semester or subject does not exist, belongs to another
 * owner, or the subject belongs to a different semester.
 *
 * Raised by the repository when the database rejects the composite
 * `(semester_id, user_id)` or `(subject_id, semester_id, user_id)` foreign
 * key, so a direct caller cannot file a task under a term it does not own
 * (D028, D035).
 */
export class TaskOwnershipError extends Error {
  constructor() {
    super(
      "That semester or subject does not exist, or it belongs to someone else.",
    );
    this.name = "TaskOwnershipError";
  }
}

export class TaskValidationError extends Error {
  readonly issues: readonly TaskFieldIssue[];

  constructor(issues: readonly TaskFieldIssue[]) {
    super(
      issues.length > 0
        ? issues.map((issue) => issue.message).join(" ")
        : "Invalid task details.",
    );
    this.name = "TaskValidationError";
    this.issues = issues;
  }
}

function toValidationError(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[];
}): TaskValidationError {
  return new TaskValidationError(
    error.issues.map((issue) => ({
      path: String(issue.path[0] ?? "task"),
      message: issue.message,
    })),
  );
}

/** Validates a task create payload at the server boundary. */
export function parseTaskCreateInput(input: unknown): CreateTaskInput {
  const result = createTaskInputSchema.safeParse(input);

  if (!result.success) {
    throw toValidationError(result.error);
  }

  return result.data;
}

/** Validates the shape of a task edit payload. */
export function parseTaskPatch(input: unknown): TaskPatch {
  const result = taskPatchSchema.safeParse(input);

  if (!result.success) {
    throw toValidationError(result.error);
  }

  return result.data;
}

/**
 * Throws unless the complete record satisfies every cross-field rule.
 *
 * Called after a patch is merged into the stored record, because a patch
 * that only sets `subjectId` cannot know whether a semester is present
 * without the stored row.
 */
export function assertTaskInvariants(fields: TaskFields): void {
  const issues = taskInvariantIssues(fields);

  if (issues.length > 0) {
    throw new TaskValidationError(issues);
  }
}
