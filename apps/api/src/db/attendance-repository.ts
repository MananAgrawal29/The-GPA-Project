import { and, eq, gte, lte } from "drizzle-orm";
import type { Database } from "./client.js";
import {
  attendanceRecordHistory,
  attendanceRecords,
  classOccurrences,
  type AttendanceRecordHistoryRow,
  type AttendanceRecordRow,
} from "./schema.js";
import {
  AttendanceConflictError,
  AttendanceOccurrenceNotSchedulableError,
  AttendanceOwnershipError,
  AttendanceValidationError,
  validateAttendancePatch,
  validateCreateAttendanceInput,
} from "../domain/attendance-repository.js";
import type {
  AttendanceListFilter,
  AttendanceRecord,
  AttendanceRecordHistory,
} from "@gpa/shared";

function toRecord(row: AttendanceRecordRow): AttendanceRecord {
  return {
    id: row.id,
    occurrenceId: row.occurrenceId,
    semesterId: row.semesterId,
    userId: row.userId,
    status: row.status,
    markedAt: row.markedAt.toISOString(),
    note: row.note ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toHistory(row: AttendanceRecordHistoryRow): AttendanceRecordHistory {
  return {
    id: row.id,
    attendanceRecordId: row.attendanceRecordId,
    semesterId: row.semesterId,
    userId: row.userId,
    actorUserId: row.actorUserId,
    previousStatus: row.previousStatus ?? null,
    previousNote: row.previousNote ?? null,
    newStatus: row.newStatus,
    newNote: row.newNote ?? null,
    changedAt: row.changedAt.toISOString(),
  };
}

function canNameSemester(semesterId: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    semesterId,
  );
}

export async function createAttendance(
  db: Database,
  userId: string,
  semesterId: string,
  occurrenceId: string,
  input: unknown,
): Promise<AttendanceRecord> {
  const validated = validateCreateAttendanceInput(input);

  if (validated.occurrenceId !== occurrenceId) {
    throw new AttendanceValidationError([
      { path: "occurrenceId", message: "Occurrence id mismatch." },
    ]);
  }

  if (!canNameSemester(semesterId) || !canNameSemester(occurrenceId)) {
    throw new AttendanceOwnershipError();
  }

  return db.transaction(async (tx) => {
    // 1. Lock the occurrence first.
    const [occurrence] = await tx
      .select()
      .from(classOccurrences)
      .where(
        and(
          eq(classOccurrences.id, occurrenceId),
          eq(classOccurrences.semesterId, semesterId),
          eq(classOccurrences.userId, userId),
        ),
      )
      .for("update")
      .limit(1);

    if (occurrence === undefined) {
      throw new AttendanceOwnershipError();
    }

    if (occurrence.status !== "scheduled") {
      throw new AttendanceOccurrenceNotSchedulableError();
    }

    // Reject existing attendance.
    const [existing] = await tx
      .select({ id: attendanceRecords.id })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.occurrenceId, occurrenceId))
      .limit(1);

    if (existing !== undefined) {
      throw new AttendanceConflictError();
    }

    // 2. Insert the attendance record.
    let recordRow: AttendanceRecordRow;
    try {
      const [inserted] = await tx
        .insert(attendanceRecords)
        .values({
          occurrenceId,
          semesterId,
          userId,
          status: validated.status,
          note: validated.note,
        })
        .returning();
      recordRow = inserted!;
    } catch (error) {
      // Unique constraint backstop.
      if (
        error instanceof Error &&
        /attendance_records_occurrence_id_unique/i.test(error.message)
      ) {
        throw new AttendanceConflictError();
      }
      throw error;
    }

    // 3. Insert initial history row.
    await tx.insert(attendanceRecordHistory).values({
      attendanceRecordId: recordRow.id,
      semesterId,
      userId,
      actorUserId: userId,
      previousStatus: null,
      previousNote: null,
      newStatus: validated.status,
      newNote: validated.note,
    });

    return toRecord(recordRow);
  });
}

export async function getAttendance(
  db: Database,
  userId: string,
  semesterId: string,
  occurrenceId: string,
): Promise<AttendanceRecord | null> {
  if (!canNameSemester(semesterId) || !canNameSemester(occurrenceId)) {
    return null;
  }

  const [row] = await db
    .select()
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.occurrenceId, occurrenceId),
        eq(attendanceRecords.semesterId, semesterId),
        eq(attendanceRecords.userId, userId),
      ),
    )
    .limit(1);

  return row === undefined ? null : toRecord(row);
}

export async function getAttendanceById(
  db: Database,
  userId: string,
  semesterId: string,
  attendanceId: string,
): Promise<AttendanceRecord | null> {
  if (!canNameSemester(semesterId)) return null;

  const [row] = await db
    .select()
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.id, attendanceId),
        eq(attendanceRecords.semesterId, semesterId),
        eq(attendanceRecords.userId, userId),
      ),
    )
    .limit(1);

  return row === undefined ? null : toRecord(row);
}

export async function updateAttendance(
  db: Database,
  userId: string,
  semesterId: string,
  occurrenceId: string,
  patchInput: unknown,
): Promise<AttendanceRecord> {
  const patch = validateAttendancePatch(patchInput);

  if (!canNameSemester(semesterId) || !canNameSemester(occurrenceId)) {
    throw new AttendanceOwnershipError();
  }

  return db.transaction(async (tx) => {
    // 1. Lock the occurrence first.
    const [occurrence] = await tx
      .select()
      .from(classOccurrences)
      .where(
        and(
          eq(classOccurrences.id, occurrenceId),
          eq(classOccurrences.semesterId, semesterId),
          eq(classOccurrences.userId, userId),
        ),
      )
      .for("update")
      .limit(1);

    if (occurrence === undefined) {
      throw new AttendanceOwnershipError();
    }

    // 2. Lock the attendance record second.
    const [recordRow] = await tx
      .select()
      .from(attendanceRecords)
      .where(
        and(
          eq(attendanceRecords.occurrenceId, occurrenceId),
          eq(attendanceRecords.semesterId, semesterId),
          eq(attendanceRecords.userId, userId),
        ),
      )
      .for("update")
      .limit(1);

    if (recordRow === undefined) {
      throw new AttendanceOwnershipError();
    }

    const newStatus = patch.status ?? recordRow.status;
    const newNote =
      patch.note === undefined ? (recordRow.note ?? null) : patch.note;

    // No-op short-circuit: no history row.
    if (
      newStatus === recordRow.status &&
      newNote === (recordRow.note ?? null)
    ) {
      return toRecord(recordRow);
    }

    // 3. Update state.
    const [updated] = await tx
      .update(attendanceRecords)
      .set({
        status: newStatus,
        note: newNote,
        updatedAt: new Date(),
      })
      .where(eq(attendanceRecords.id, recordRow.id))
      .returning();

    const updatedRow = updated!;

    // 4. Insert history row.
    await tx.insert(attendanceRecordHistory).values({
      attendanceRecordId: recordRow.id,
      semesterId,
      userId,
      actorUserId: userId,
      previousStatus: recordRow.status,
      previousNote: recordRow.note ?? null,
      newStatus: newStatus,
      newNote: newNote,
    });

    return toRecord(updatedRow);
  });
}

export async function listAttendance(
  db: Database,
  userId: string,
  semesterId: string,
  filter?: AttendanceListFilter,
): Promise<AttendanceRecord[]> {
  if (!canNameSemester(semesterId)) return [];

  const conditions = [
    eq(attendanceRecords.semesterId, semesterId),
    eq(attendanceRecords.userId, userId),
  ];

  if (filter?.status !== undefined) {
    conditions.push(eq(attendanceRecords.status, filter.status));
  }

  if (filter?.fromDate !== undefined) {
    conditions.push(gte(classOccurrences.date, filter.fromDate));
  }

  if (filter?.toDate !== undefined) {
    conditions.push(lte(classOccurrences.date, filter.toDate));
  }

  const rows = await db
    .select({ record: attendanceRecords })
    .from(attendanceRecords)
    .innerJoin(
      classOccurrences,
      eq(classOccurrences.id, attendanceRecords.occurrenceId),
    )
    .where(and(...conditions))
    .orderBy(
      classOccurrences.date,
      classOccurrences.startTime,
      attendanceRecords.createdAt,
      attendanceRecords.id,
    );

  return rows.map((row) => toRecord(row.record));
}

export async function listAttendanceHistory(
  db: Database,
  userId: string,
  semesterId: string,
  attendanceId: string,
): Promise<AttendanceRecordHistory[]> {
  if (!canNameSemester(semesterId)) return [];

  // Ownership check via attendance record.
  const [record] = await db
    .select({ id: attendanceRecords.id })
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.id, attendanceId),
        eq(attendanceRecords.semesterId, semesterId),
        eq(attendanceRecords.userId, userId),
      ),
    )
    .limit(1);

  if (record === undefined) return [];

  const rows = await db
    .select()
    .from(attendanceRecordHistory)
    .where(
      and(
        eq(attendanceRecordHistory.attendanceRecordId, attendanceId),
        eq(attendanceRecordHistory.semesterId, semesterId),
        eq(attendanceRecordHistory.userId, userId),
      ),
    )
    .orderBy(attendanceRecordHistory.changedAt, attendanceRecordHistory.id);

  return rows.map(toHistory);
}

/**
 * Reads the history of one occurrence's current attendance record.
 *
 * Returns `null` when the occurrence is invalid, missing, or owned by
 * someone else, so the caller can answer 404 without disclosing which.
 * An owned occurrence that has never been marked has no record and no
 * history, which is a legitimate empty list rather than a miss.
 * Ordering is inherited from `listAttendanceHistory`.
 */
export async function listAttendanceHistoryForOccurrence(
  db: Database,
  userId: string,
  semesterId: string,
  occurrenceId: string,
): Promise<AttendanceRecordHistory[] | null> {
  if (!canNameSemester(semesterId) || !canNameSemester(occurrenceId)) {
    return null;
  }

  const [occurrence] = await db
    .select({ id: classOccurrences.id })
    .from(classOccurrences)
    .where(
      and(
        eq(classOccurrences.id, occurrenceId),
        eq(classOccurrences.semesterId, semesterId),
        eq(classOccurrences.userId, userId),
      ),
    )
    .limit(1);

  if (occurrence === undefined) return null;

  const [record] = await db
    .select({ id: attendanceRecords.id })
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.occurrenceId, occurrenceId),
        eq(attendanceRecords.semesterId, semesterId),
        eq(attendanceRecords.userId, userId),
      ),
    )
    .limit(1);

  if (record === undefined) return [];

  return listAttendanceHistory(db, userId, semesterId, record.id);
}
