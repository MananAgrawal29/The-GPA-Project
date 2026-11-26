import { z } from "zod";
import {
  type AttendanceSummaryFilter,
  type AttendanceSummaryTotals,
  type AttendanceTargetSummary,
} from "@gpa/shared";

const calendarDateSchema = z.iso.date();
const subjectIdSchema = z.uuid();

/**
 * Pure attendance-summary logic (D038).
 *
 * Nothing here reads a database, a clock, or the request. Counts arrive
 * from one aggregate query; this module derives the percentages, enforces
 * the occurrence-count invariants, and projects an optional target.
 */

/** One rejected input, reported in the uniform API error envelope. */
export interface AttendanceSummaryIssue {
  readonly path: string;
  readonly message: string;
}

/** Raw integer counts for one range, before derived fields are added. */
export interface AttendanceCounts {
  readonly totalOccurrenceCount: number;
  readonly heldCount: number;
  readonly upcomingCount: number;
  readonly cancelledCount: number;
  readonly markedCount: number;
  readonly presentCount: number;
  readonly absentCount: number;
  readonly excusedCount: number;
  readonly markedCancelledCount: number;
}

/** Counts for one subject, as returned by the aggregate query. */
export interface AttendanceSubjectCounts extends AttendanceCounts {
  readonly subjectId: string;
  readonly subjectName: string;
}

/** A semester's own date bounds; either side may be unset. */
export interface SemesterDateWindow {
  readonly startDate: string | null;
  readonly endDate: string | null;
}

/** Percentages are exact from integers, then rounded for display only. */
export function roundPercentage(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Integer ceiling division.
 *
 * `xmin` can be negative, so this is deliberately `Math.ceil` over a
 * positive divisor rather than a bit trick that only works for
 * non-negative numerators.
 */
export function ceilingDivide(numerator: number, divisor: number): number {
  return Math.ceil(numerator / divisor);
}

export function emptyAttendanceCounts(): AttendanceCounts {
  return {
    totalOccurrenceCount: 0,
    heldCount: 0,
    upcomingCount: 0,
    cancelledCount: 0,
    markedCount: 0,
    presentCount: 0,
    absentCount: 0,
    excusedCount: 0,
    markedCancelledCount: 0,
  };
}

/**
 * Sums grouped rows.
 *
 * Semester totals are the sum of the subject rows, so the two can never
 * disagree field by field (D038). `markedCancelledCount` is diagnostic and
 * is summed as such, outside every occurrence equation.
 */
export function sumAttendanceCounts(
  rows: readonly AttendanceCounts[],
): AttendanceCounts {
  const total = { ...emptyAttendanceCounts() };

  for (const row of rows) {
    total.totalOccurrenceCount += row.totalOccurrenceCount;
    total.heldCount += row.heldCount;
    total.upcomingCount += row.upcomingCount;
    total.cancelledCount += row.cancelledCount;
    total.markedCount += row.markedCount;
    total.presentCount += row.presentCount;
    total.absentCount += row.absentCount;
    total.excusedCount += row.excusedCount;
    total.markedCancelledCount += row.markedCancelledCount;
  }

  return total;
}

/** Adds derived counts and both percentages to raw counts. */
export function buildAttendanceTotals(
  counts: AttendanceCounts,
): AttendanceSummaryTotals {
  const unmarkedCount = counts.heldCount - counts.markedCount;
  const remainingPotentialCount = unmarkedCount + counts.upcomingCount;

  // Listed field by field on purpose: a caller may pass a subject row, and
  // spreading it would leak `subjectId`/`subjectName` into the totals.
  return {
    totalOccurrenceCount: counts.totalOccurrenceCount,
    heldCount: counts.heldCount,
    upcomingCount: counts.upcomingCount,
    cancelledCount: counts.cancelledCount,
    markedCount: counts.markedCount,
    presentCount: counts.presentCount,
    absentCount: counts.absentCount,
    excusedCount: counts.excusedCount,
    markedCancelledCount: counts.markedCancelledCount,
    unmarkedCount,
    remainingPotentialCount,
    attendancePercentage:
      counts.markedCount === 0
        ? null
        : roundPercentage((counts.presentCount / counts.markedCount) * 100),
    excusedInclusivePercentage:
      counts.markedCount === 0
        ? null
        : roundPercentage(
            ((counts.presentCount + counts.excusedCount) / counts.markedCount) *
              100,
          ),
  };
}

/**
 * Projects a target (D038).
 *
 * Every remaining potential class is assumed to be recorded: a present
 * mark helps, absent and excused marks do not. `xmin` is the minimum
 * number of those classes that must end up present for the final
 * percentage to reach the target:
 *
 *   (present + x) / (marked + remaining) >= target / 100
 *
 * Because the assumption records every remaining class, leaving classes
 * unmarked forever does not count as reaching the target.
 */
export function computeAttendanceTarget(
  totals: AttendanceSummaryTotals,
  percent: number,
): AttendanceTargetSummary {
  const marked = totals.markedCount;
  const present = totals.presentCount;
  const remaining = totals.remainingPotentialCount;
  const currentlyAtOrAboveTarget =
    marked > 0 && present * 100 >= percent * marked;

  if (marked === 0 && remaining === 0) {
    return {
      percent,
      state: "no_data",
      currentlyAtOrAboveTarget,
      maxPossiblePercentage: null,
      neededToReach: null,
      canMiss: null,
    };
  }

  const eventualTotal = marked + remaining;
  const xmin = ceilingDivide(percent * eventualTotal - 100 * present, 100);
  const maxPossiblePercentage = roundPercentage(
    ((present + remaining) / eventualTotal) * 100,
  );

  if (xmin <= 0) {
    return {
      percent,
      state: "achieved",
      currentlyAtOrAboveTarget,
      maxPossiblePercentage,
      neededToReach: 0,
      canMiss: remaining,
    };
  }

  if (xmin <= remaining) {
    return {
      percent,
      state: "reachable",
      currentlyAtOrAboveTarget,
      maxPossiblePercentage,
      neededToReach: xmin,
      canMiss: remaining - xmin,
    };
  }

  return {
    percent,
    state: "unreachable",
    currentlyAtOrAboveTarget,
    maxPossiblePercentage,
    neededToReach: null,
    canMiss: null,
  };
}

type ParsedFilter =
  | { readonly ok: true; readonly filter: AttendanceSummaryFilter }
  | { readonly ok: false; readonly issues: readonly AttendanceSummaryIssue[] };

function queryString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Parses and validates summary query parameters.
 *
 * `asOf` is required and the server never substitutes a date of its own
 * (D034). `from` and `to` are both-or-neither; a single bound is rejected
 * rather than guessed.
 */
export function parseAttendanceSummaryFilter(
  query: Record<string, unknown>,
): ParsedFilter {
  const issues: AttendanceSummaryIssue[] = [];

  const asOf = queryString(query.asOf);
  if (asOf === undefined || asOf.trim() === "") {
    issues.push({
      path: "asOf",
      message: "Provide the local calendar date as asOf.",
    });
  } else if (!calendarDateSchema.safeParse(asOf).success) {
    issues.push({
      path: "asOf",
      message: "Use a calendar date such as 2026-11-26.",
    });
  }

  const fromDate = queryString(query.from);
  const toDate = queryString(query.to);

  if (fromDate === undefined && toDate !== undefined) {
    issues.push({
      path: "fromDate",
      message: "Provide both from and to, or neither.",
    });
  }

  if (fromDate !== undefined && toDate === undefined) {
    issues.push({
      path: "toDate",
      message: "Provide both from and to, or neither.",
    });
  }

  if (
    fromDate !== undefined &&
    !calendarDateSchema.safeParse(fromDate).success
  ) {
    issues.push({
      path: "fromDate",
      message: "Use a calendar date such as 2026-07-01.",
    });
  }

  if (toDate !== undefined && !calendarDateSchema.safeParse(toDate).success) {
    issues.push({
      path: "toDate",
      message: "Use a calendar date such as 2026-07-01.",
    });
  }

  const rawTarget = queryString(query.target);
  let target: number | undefined;
  if (rawTarget !== undefined) {
    if (!/^\d{1,3}$/.test(rawTarget)) {
      issues.push({
        path: "target",
        message: "Use a whole percentage from 1 to 100.",
      });
    } else {
      const parsedTarget = Number(rawTarget);
      if (parsedTarget < 1 || parsedTarget > 100) {
        issues.push({
          path: "target",
          message: "Use a whole percentage from 1 to 100.",
        });
      } else {
        target = parsedTarget;
      }
    }
  }

  const subjectId = queryString(query.subjectId);
  if (
    subjectId !== undefined &&
    !subjectIdSchema.safeParse(subjectId).success
  ) {
    issues.push({
      path: "subjectId",
      message: "That subject id is not valid.",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    filter: {
      asOf: asOf as string,
      ...(fromDate === undefined ? {} : { fromDate }),
      ...(toDate === undefined ? {} : { toDate }),
      ...(target === undefined ? {} : { target }),
      ...(subjectId === undefined ? {} : { subjectId }),
    },
  };
}

type RangeResult =
  | { readonly ok: true; readonly fromDate: string; readonly toDate: string }
  | {
      readonly ok: false;
      readonly code:
        | "semester_dates_required"
        | "range_outside_semester"
        | "validation_failed";
      readonly message: string;
      readonly issues: readonly AttendanceSummaryIssue[];
    };

const MISSING_DATES_MESSAGE =
  "This semester has no complete date range. Provide explicit from and to dates.";

/**
 * Resolves the inclusive range a summary covers.
 *
 * Omitted bounds use the semester's own dates, and an undated semester is
 * an explicit refusal rather than a partial summary. Explicit bounds are
 * clamped to the semester's dates when both exist.
 */
export function resolveAttendanceSummaryRange(
  filter: Pick<AttendanceSummaryFilter, "fromDate" | "toDate">,
  semester: SemesterDateWindow,
): RangeResult {
  const fromInput = filter.fromDate;
  const toInput = filter.toDate;

  if (fromInput === undefined || toInput === undefined) {
    if (semester.startDate === null || semester.endDate === null) {
      return {
        ok: false,
        code: "semester_dates_required",
        message: MISSING_DATES_MESSAGE,
        issues: [
          { path: "fromDate", message: MISSING_DATES_MESSAGE },
          { path: "toDate", message: MISSING_DATES_MESSAGE },
        ],
      };
    }

    return {
      ok: true,
      fromDate: semester.startDate,
      toDate: semester.endDate,
    };
  }

  if (fromInput > toInput) {
    return {
      ok: false,
      code: "validation_failed",
      message: "The from date must be on or before the to date.",
      issues: [
        {
          path: "toDate",
          message: "The from date must be on or before the to date.",
        },
      ],
    };
  }

  const fromDate =
    semester.startDate !== null && fromInput < semester.startDate
      ? semester.startDate
      : fromInput;
  const toDate =
    semester.endDate !== null && toInput > semester.endDate
      ? semester.endDate
      : toInput;

  if (fromDate > toDate) {
    return {
      ok: false,
      code: "range_outside_semester",
      message: "That range does not overlap the semester's dates.",
      issues: [
        {
          path: "fromDate",
          message: "That range does not overlap the semester's dates.",
        },
        {
          path: "toDate",
          message: "That range does not overlap the semester's dates.",
        },
      ],
    };
  }

  return { ok: true, fromDate, toDate };
}
