import {
  attendancePatchSchema,
  createAttendanceInputSchema,
  type AttendancePatch,
  type CreateAttendanceInput,
} from "@gpa/shared";

/** One rejected field, reported alongside an error. */
export interface AttendanceFieldIssue {
  readonly path: string;
  readonly message: string;
}

/** The semester/occurrence does not exist, or belongs to someone else. */
export class AttendanceOwnershipError extends Error {
  constructor() {
    super(
      "That attendance record does not exist, or it belongs to someone else.",
    );
    this.name = "AttendanceOwnershipError";
  }
}

/** An attendance payload or state transition is invalid. */
export class AttendanceValidationError extends Error {
  readonly issues: readonly AttendanceFieldIssue[];

  constructor(issues: readonly AttendanceFieldIssue[]) {
    super(
      issues.length > 0
        ? issues.map((issue) => issue.message).join(" ")
        : "Invalid attendance details.",
    );
    this.name = "AttendanceValidationError";
    this.issues = issues;
  }
}

/** A second attendance record for the same occurrence was attempted. */
export class AttendanceConflictError extends Error {
  constructor() {
    super("Attendance has already been recorded for this class.");
    this.name = "AttendanceConflictError";
  }
}

function toFieldIssues(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): AttendanceFieldIssue[] {
  return issues.map((issue) => ({
    path: String(issue.path[0] ?? "input"),
    message: issue.message,
  }));
}

export function validateCreateAttendanceInput(
  input: unknown,
): CreateAttendanceInput {
  const result = createAttendanceInputSchema.safeParse(input);

  if (!result.success) {
    throw new AttendanceValidationError(toFieldIssues(result.error.issues));
  }

  return result.data;
}

export function validateAttendancePatch(input: unknown): AttendancePatch {
  const result = attendancePatchSchema.safeParse(input);

  if (!result.success) {
    throw new AttendanceValidationError(toFieldIssues(result.error.issues));
  }

  return result.data;
}

/** Thrown when an occurrence is not in a schedulable state. */
export class AttendanceOccurrenceNotSchedulableError extends AttendanceValidationError {
  constructor() {
    super([
      {
        path: "occurrenceId",
        message: "Attendance cannot be recorded for a cancelled class.",
      },
    ]);
    this.name = "AttendanceOccurrenceNotSchedulableError";
  }
}
