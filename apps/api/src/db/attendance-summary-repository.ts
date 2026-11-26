import { and, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { Database } from "./client.js";
import {
  attendanceRecords,
  classOccurrences,
  semesters,
  subjects,
} from "./schema.js";
import type {
  AttendanceSubjectCounts,
  SemesterDateWindow,
} from "../domain/attendance-summary.js";

/**
 * One aggregate read for attendance summaries (D038).
 *
 * The query groups held, upcoming, and cancelled occurrences by subject
 * and counts current attendance rows through a left join. It never writes,
 * never generates occurrences, and never reads the history table.
 */

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

/** A semester's own date bounds, or `null` when it does not exist for this owner. */
export async function getSemesterDateWindow(
  db: Database,
  userId: string,
  semesterId: string,
): Promise<SemesterDateWindow | null> {
  if (!isUuidLike(semesterId)) {
    return null;
  }

  const [row] = await db
    .select({
      startDate: semesters.startDate,
      endDate: semesters.endDate,
    })
    .from(semesters)
    .where(and(eq(semesters.id, semesterId), eq(semesters.userId, userId)))
    .limit(1);

  return row ?? null;
}

export interface AttendanceSummaryQuery {
  readonly fromDate: string;
  readonly toDate: string;
  readonly asOf: string;
  readonly subjectId?: string;
}

/**
 * Counts occurrences and records per subject for one inclusive range.
 *
 * Held means scheduled with `date <= asOf`; upcoming means scheduled with
 * `date > asOf`; cancelled occurrences are counted but their attendance
 * rows never reach a status count. The join is safe one-to-one because
 * `attendance_records` has a unique occurrence constraint.
 */
export async function getAttendanceSummaryCounts(
  db: Database,
  userId: string,
  semesterId: string,
  query: AttendanceSummaryQuery,
): Promise<AttendanceSubjectCounts[]> {
  if (!isUuidLike(semesterId)) {
    return [];
  }

  const held = sql`${classOccurrences.status} = 'scheduled' and ${classOccurrences.date} <= ${query.asOf}`;
  const upcoming = sql`${classOccurrences.status} = 'scheduled' and ${classOccurrences.date} > ${query.asOf}`;
  const cancelled = sql`${classOccurrences.status} = 'cancelled'`;

  const occurrenceCount = (condition: SQL): SQL<number> =>
    sql<number>`(count(*) filter (where ${condition}))::int`;

  const recordCount = (condition: SQL): SQL<number> =>
    sql<number>`(count(${attendanceRecords.id}) filter (where ${condition}))::int`;

  const conditions = [
    eq(classOccurrences.semesterId, semesterId),
    eq(classOccurrences.userId, userId),
    gte(classOccurrences.date, query.fromDate),
    lte(classOccurrences.date, query.toDate),
  ];

  if (query.subjectId !== undefined) {
    conditions.push(eq(classOccurrences.subjectId, query.subjectId));
  }

  return db
    .select({
      subjectId: classOccurrences.subjectId,
      subjectName: subjects.name,
      totalOccurrenceCount: occurrenceCount(sql`true`),
      heldCount: occurrenceCount(held),
      upcomingCount: occurrenceCount(upcoming),
      cancelledCount: occurrenceCount(cancelled),
      markedCount: recordCount(held),
      presentCount: recordCount(
        sql`${held} and ${attendanceRecords.status} = 'present'`,
      ),
      absentCount: recordCount(
        sql`${held} and ${attendanceRecords.status} = 'absent'`,
      ),
      excusedCount: recordCount(
        sql`${held} and ${attendanceRecords.status} = 'excused'`,
      ),
      markedCancelledCount: recordCount(cancelled),
    })
    .from(classOccurrences)
    .leftJoin(
      attendanceRecords,
      and(
        eq(attendanceRecords.occurrenceId, classOccurrences.id),
        eq(attendanceRecords.semesterId, semesterId),
        eq(attendanceRecords.userId, userId),
      ),
    )
    .innerJoin(
      subjects,
      and(
        eq(subjects.id, classOccurrences.subjectId),
        eq(subjects.semesterId, semesterId),
        eq(subjects.userId, userId),
      ),
    )
    .where(and(...conditions))
    .groupBy(classOccurrences.subjectId, subjects.name)
    .orderBy(subjects.name, classOccurrences.subjectId);
}
