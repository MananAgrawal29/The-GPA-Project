import { z } from "zod";

/**
 * Attendance summary contracts (D038).
 *
 * A summary counts the current `attendance_records` rows that belong to
 * held, scheduled occurrences inside one date range. Unmarked and
 * cancelled classes are reported but never enter a percentage
 * denominator, and settled history is never consulted.
 */

const calendarDateSchema = z.iso.date();

/** The four target outcomes; `no_data` is not "unreachable". */
export const ATTENDANCE_TARGET_STATES = [
  "no_data",
  "achieved",
  "reachable",
  "unreachable",
] as const;

export type AttendanceTargetState = (typeof ATTENDANCE_TARGET_STATES)[number];

export const attendanceTargetStateSchema = z.enum(ATTENDANCE_TARGET_STATES);

/**
 * Occurrence counts for one range.
 *
 * `markedCancelledCount` is a record diagnostic, not an occurrence count:
 * it counts attendance rows attached to cancelled occurrences, which are
 * excluded from every other figure and from every occurrence equation.
 */
export const attendanceSummaryTotalsSchema = z.object({
  totalOccurrenceCount: z.number().int().nonnegative(),
  heldCount: z.number().int().nonnegative(),
  upcomingCount: z.number().int().nonnegative(),
  cancelledCount: z.number().int().nonnegative(),
  markedCount: z.number().int().nonnegative(),
  presentCount: z.number().int().nonnegative(),
  absentCount: z.number().int().nonnegative(),
  excusedCount: z.number().int().nonnegative(),
  unmarkedCount: z.number().int().nonnegative(),
  remainingPotentialCount: z.number().int().nonnegative(),
  markedCancelledCount: z.number().int().nonnegative(),
  attendancePercentage: z.number().min(0).max(100).nullable(),
  excusedInclusivePercentage: z.number().min(0).max(100).nullable(),
});

export type AttendanceSummaryTotals = z.infer<
  typeof attendanceSummaryTotalsSchema
>;

/**
 * The conservative target projection (D038).
 *
 * `neededToReach` and `canMiss` are `null` exactly when the state is
 * `no_data` or `unreachable`; otherwise they add up to
 * `remainingPotentialCount`.
 */
export const attendanceTargetSummarySchema = z.object({
  percent: z.number().int().min(1).max(100),
  state: attendanceTargetStateSchema,
  currentlyAtOrAboveTarget: z.boolean(),
  maxPossiblePercentage: z.number().min(0).max(100).nullable(),
  neededToReach: z.number().int().nonnegative().nullable(),
  canMiss: z.number().int().nonnegative().nullable(),
});

export type AttendanceTargetSummary = z.infer<
  typeof attendanceTargetSummarySchema
>;

export const attendanceSubjectSummarySchema = z.object({
  subjectId: z.uuid(),
  subjectName: z.string().min(1),
  totals: attendanceSummaryTotalsSchema,
  target: attendanceTargetSummarySchema.nullable(),
});

export type AttendanceSubjectSummary = z.infer<
  typeof attendanceSubjectSummarySchema
>;

export const attendanceSummarySchema = z.object({
  semesterId: z.uuid(),
  fromDate: calendarDateSchema,
  toDate: calendarDateSchema,
  asOfDate: calendarDateSchema,
  generatedOnly: z.literal(true),
  totals: attendanceSummaryTotalsSchema,
  target: attendanceTargetSummarySchema.nullable(),
  subjects: z.array(attendanceSubjectSummarySchema),
});

export type AttendanceSummary = z.infer<typeof attendanceSummarySchema>;

export const attendanceSummaryResponseSchema = z.object({
  summary: attendanceSummarySchema,
});

export type AttendanceSummaryResponse = z.infer<
  typeof attendanceSummaryResponseSchema
>;

/**
 * A parsed summary request.
 *
 * `asOf` is required (D034): the client states the local calendar date
 * and the server never infers one. `fromDate`/`toDate` are supplied
 * together or not at all.
 */
export const attendanceSummaryFilterSchema = z.object({
  asOf: calendarDateSchema,
  fromDate: calendarDateSchema.optional(),
  toDate: calendarDateSchema.optional(),
  target: z.number().int().min(1).max(100).optional(),
  subjectId: z.uuid().optional(),
});

export type AttendanceSummaryFilter = z.infer<
  typeof attendanceSummaryFilterSchema
>;
