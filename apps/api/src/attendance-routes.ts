import { and, eq } from "drizzle-orm";
import type { Express, Request, RequestHandler, Response } from "express";
import type { FieldIssue } from "@gpa/shared";
import {
  attendancePatchSchema,
  createAttendanceInputSchema,
} from "@gpa/shared";
import { classOccurrenceIdSchema, semesterIdSchema } from "@gpa/shared";
import type { AuthBoundary } from "./auth/session.js";
import type { Database } from "./db/client.js";
import {
  createAttendance,
  listAttendance,
  listAttendanceHistoryForOccurrence,
  updateAttendance,
} from "./db/attendance-repository.js";
import {
  getAttendanceSummaryCounts,
  getSemesterDateWindow,
} from "./db/attendance-summary-repository.js";
import {
  buildAttendanceTotals,
  computeAttendanceTarget,
  parseAttendanceSummaryFilter,
  resolveAttendanceSummaryRange,
  sumAttendanceCounts,
} from "./domain/attendance-summary.js";
import {
  AttendanceConflictError,
  AttendanceOccurrenceNotSchedulableError,
  AttendanceOwnershipError,
  AttendanceValidationError,
} from "./domain/attendance-repository.js";
import { semesters } from "./db/schema.js";

interface RequestContext {
  readonly userId: string;
  readonly database: Database;
}

type Handler = (
  request: Request,
  response: Response,
  context: RequestContext,
) => Promise<void>;

export interface AttendanceRoutesOptions {
  readonly auth: AuthBoundary;
  readonly database: Database | undefined;
}

function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
  issues?: readonly FieldIssue[],
): void {
  response.status(status).json({
    error: {
      code,
      message,
      ...(issues === undefined ? {} : { issues }),
    },
  });
}

function sendSemesterNotFound(response: Response): void {
  sendError(
    response,
    404,
    "semester_not_found",
    "That semester does not exist, or it belongs to someone else.",
  );
}

function sendOccurrenceNotFound(response: Response): void {
  sendError(
    response,
    404,
    "class_occurrence_not_found",
    "That class occurrence does not exist, or it belongs to someone else.",
  );
}

function pathParam(request: Request, name: string): string {
  const value = request.params[name];
  return typeof value === "string" ? value : "";
}

async function ownsSemester(
  db: Database,
  userId: string,
  semesterId: string,
): Promise<boolean> {
  if (!semesterIdSchema.safeParse(semesterId).success) {
    return false;
  }

  const [row] = await db
    .select({ id: semesters.id })
    .from(semesters)
    .where(and(eq(semesters.id, semesterId), eq(semesters.userId, userId)))
    .limit(1);

  return row !== undefined;
}

function toFieldIssues(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): FieldIssue[] {
  return issues.map((issue) => ({
    path: String(issue.path[0] ?? "input"),
    message: issue.message,
  }));
}

export function registerAttendanceRoutes(
  app: Express,
  options: AttendanceRoutesOptions,
): void {
  const { auth, database } = options;

  const guarded =
    (handler: Handler): RequestHandler =>
    async (request, response) => {
      if (!auth.configured) {
        sendError(
          response,
          503,
          "auth_not_configured",
          "Sign-in is not configured on this server, so personal data is unavailable.",
        );
        return;
      }

      if (database === undefined) {
        sendError(
          response,
          503,
          "database_not_configured",
          "No database is configured on this server, so personal data is unavailable.",
        );
        return;
      }

      const resolved = auth.resolveUserId(request);
      const userId = resolved?.trim() ?? "";

      if (userId === "") {
        sendError(response, 401, "unauthenticated", "Sign in to continue.");
        return;
      }

      try {
        await handler(request, response, { userId, database });
      } catch (error) {
        if (error instanceof AttendanceOccurrenceNotSchedulableError) {
          sendError(
            response,
            422,
            "occurrence_not_schedulable",
            "Attendance cannot be recorded for a cancelled class.",
            error.issues,
          );
          return;
        }

        if (error instanceof AttendanceValidationError) {
          sendError(
            response,
            422,
            "validation_failed",
            "Some of those details are not valid.",
            error.issues,
          );
          return;
        }

        if (error instanceof AttendanceOwnershipError) {
          sendOccurrenceNotFound(response);
          return;
        }

        if (error instanceof AttendanceConflictError) {
          sendError(
            response,
            409,
            "attendance_conflict",
            "Attendance has already been recorded for this class.",
          );
          return;
        }

        throw error;
      }
    };

  // Attendance summary for a range, recomputed from current records.
  //
  // Registered before the occurrence-addressed routes so a future
  // parameterised GET cannot shadow the literal `summary` segment.
  app.get(
    "/semesters/:semesterId/attendance/summary",
    guarded(async (request, response, { userId, database }) => {
      const semesterId = pathParam(request, "semesterId");

      if (!(await ownsSemester(database, userId, semesterId))) {
        sendSemesterNotFound(response);
        return;
      }

      const parsed = parseAttendanceSummaryFilter(
        request.query as Record<string, unknown>,
      );

      if (!parsed.ok) {
        sendError(
          response,
          422,
          "validation_failed",
          "Some of those details are not valid.",
          parsed.issues,
        );
        return;
      }

      const semesterWindow = await getSemesterDateWindow(
        database,
        userId,
        semesterId,
      );

      if (semesterWindow === null) {
        sendSemesterNotFound(response);
        return;
      }

      const range = resolveAttendanceSummaryRange(
        parsed.filter,
        semesterWindow,
      );

      if (!range.ok) {
        sendError(response, 422, range.code, range.message, range.issues);
        return;
      }

      const rows = await getAttendanceSummaryCounts(
        database,
        userId,
        semesterId,
        {
          fromDate: range.fromDate,
          toDate: range.toDate,
          asOf: parsed.filter.asOf,
          ...(parsed.filter.subjectId === undefined
            ? {}
            : { subjectId: parsed.filter.subjectId }),
        },
      );

      const targetPercent = parsed.filter.target;
      const totals = buildAttendanceTotals(sumAttendanceCounts(rows));
      const subjects = rows.map((row) => {
        const subjectTotals = buildAttendanceTotals(row);

        return {
          subjectId: row.subjectId,
          subjectName: row.subjectName,
          totals: subjectTotals,
          target:
            targetPercent === undefined
              ? null
              : computeAttendanceTarget(subjectTotals, targetPercent),
        };
      });

      response.status(200).json({
        summary: {
          semesterId,
          fromDate: range.fromDate,
          toDate: range.toDate,
          asOfDate: parsed.filter.asOf,
          generatedOnly: true,
          totals,
          target:
            targetPercent === undefined
              ? null
              : computeAttendanceTarget(totals, targetPercent),
          subjects,
        },
      });
    }),
  );

  // Read the append-only history of one occurrence's current record.
  //
  // Kept beside the other attribute-addressed routes. A foreign or unknown
  // occurrence is a 404, never an empty list; an owned but unmarked
  // occurrence legitimately has no history yet.
  app.get(
    "/semesters/:semesterId/attendance/:occurrenceId/history",
    guarded(async (request, response, { userId, database }) => {
      const semesterId = pathParam(request, "semesterId");
      const occurrenceId = pathParam(request, "occurrenceId");

      if (!classOccurrenceIdSchema.safeParse(occurrenceId).success) {
        sendOccurrenceNotFound(response);
        return;
      }

      if (!(await ownsSemester(database, userId, semesterId))) {
        sendSemesterNotFound(response);
        return;
      }

      const history = await listAttendanceHistoryForOccurrence(
        database,
        userId,
        semesterId,
        occurrenceId,
      );

      if (history === null) {
        sendOccurrenceNotFound(response);
        return;
      }

      response.status(200).json({ history });
    }),
  );

  // Load attendance state for dated occurrences in a range.
  app.get(
    "/semesters/:semesterId/attendance",
    guarded(async (request, response, { userId, database }) => {
      const semesterId = pathParam(request, "semesterId");

      if (!(await ownsSemester(database, userId, semesterId))) {
        sendSemesterNotFound(response);
        return;
      }

      const query = request.query as Record<string, unknown>;
      const records = await listAttendance(database, userId, semesterId, {
        fromDate: typeof query.from === "string" ? query.from : undefined,
        toDate: typeof query.to === "string" ? query.to : undefined,
      });

      response.status(200).json({ records });
    }),
  );

  // Create a mark for an unmarked occurrence.
  app.post(
    "/semesters/:semesterId/attendance",
    guarded(async (request, response, { userId, database }) => {
      const semesterId = pathParam(request, "semesterId");

      if (!(await ownsSemester(database, userId, semesterId))) {
        sendSemesterNotFound(response);
        return;
      }

      const body = (request.body ?? {}) as Record<string, unknown>;
      const parsed = createAttendanceInputSchema.safeParse(body);

      if (!parsed.success) {
        sendError(
          response,
          422,
          "validation_failed",
          "Some of those details are not valid.",
          toFieldIssues(parsed.error.issues),
        );
        return;
      }

      const record = await createAttendance(
        database,
        userId,
        semesterId,
        parsed.data.occurrenceId,
        parsed.data,
      );

      response.status(201).json({ record });
    }),
  );

  // Correct an existing mark by occurrence.
  app.patch(
    "/semesters/:semesterId/attendance/:occurrenceId",
    guarded(async (request, response, { userId, database }) => {
      const semesterId = pathParam(request, "semesterId");
      const occurrenceId = pathParam(request, "occurrenceId");

      if (!classOccurrenceIdSchema.safeParse(occurrenceId).success) {
        sendOccurrenceNotFound(response);
        return;
      }

      if (!(await ownsSemester(database, userId, semesterId))) {
        sendSemesterNotFound(response);
        return;
      }

      const body = (request.body ?? {}) as Record<string, unknown>;
      const parsed = attendancePatchSchema.safeParse(body);

      if (!parsed.success) {
        sendError(
          response,
          422,
          "validation_failed",
          "Some of those details are not valid.",
          toFieldIssues(parsed.error.issues),
        );
        return;
      }

      const record = await updateAttendance(
        database,
        userId,
        semesterId,
        occurrenceId,
        parsed.data,
      );

      response.status(200).json({ record });
    }),
  );
}
