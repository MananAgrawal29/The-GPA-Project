import { z } from "zod";
import {
  attendanceHistoryResponseSchema,
  attendancePatchSchema,
  attendanceRecordSchema,
  attendanceSummaryResponseSchema,
  createAttendanceInputSchema,
  type AttendancePatch,
  type AttendanceRecord,
  type AttendanceRecordHistory,
  type AttendanceSummary,
  type CreateAttendanceInput,
} from "@gpa/shared";
import { request } from "./client";

const listResponseSchema = z.object({
  records: z.array(attendanceRecordSchema),
});

const singleResponseSchema = z.object({
  record: attendanceRecordSchema,
});

function attendancePath(semesterId: string, occurrenceId?: string): string {
  const base = `/semesters/${encodeURIComponent(semesterId)}/attendance`;
  return occurrenceId === undefined
    ? base
    : `${base}/${encodeURIComponent(occurrenceId)}`;
}

export async function listAttendance(
  semesterId: string,
  range: { fromDate?: string; toDate?: string } = {},
  signal?: AbortSignal,
): Promise<AttendanceRecord[]> {
  const params = new URLSearchParams();
  if (range.fromDate !== undefined) params.set("from", range.fromDate);
  if (range.toDate !== undefined) params.set("to", range.toDate);
  const query = params.toString();
  const path =
    query === ""
      ? attendancePath(semesterId)
      : `${attendancePath(semesterId)}?${query}`;
  const body = listResponseSchema.parse(
    await request(path, { signal: signal ?? null }),
  );
  return body.records;
}

export async function createAttendance(
  semesterId: string,
  input: CreateAttendanceInput,
): Promise<AttendanceRecord> {
  const parsed = createAttendanceInputSchema.parse(input);
  const body = singleResponseSchema.parse(
    await request(attendancePath(semesterId), {
      method: "POST",
      body: JSON.stringify(parsed),
    }),
  );
  return body.record;
}

export interface AttendanceSummaryQuery {
  readonly asOf: string;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly target?: number;
  readonly subjectId?: string;
}

/**
 * Loads a recomputed attendance summary.
 *
 * `asOf` is always sent: the browser knows the student's local calendar
 * date and the server never infers one (D034).
 */
export async function getAttendanceSummary(
  semesterId: string,
  query: AttendanceSummaryQuery,
  signal?: AbortSignal,
): Promise<AttendanceSummary> {
  const params = new URLSearchParams({ asOf: query.asOf });
  if (query.fromDate !== undefined) params.set("from", query.fromDate);
  if (query.toDate !== undefined) params.set("to", query.toDate);
  if (query.target !== undefined) params.set("target", String(query.target));
  if (query.subjectId !== undefined) params.set("subjectId", query.subjectId);

  const body = attendanceSummaryResponseSchema.parse(
    await request(
      `${attendancePath(semesterId)}/summary?${params.toString()}`,
      {
        signal: signal ?? null,
      },
    ),
  );

  return body.summary;
}

export async function getAttendanceHistory(
  semesterId: string,
  occurrenceId: string,
  signal?: AbortSignal,
): Promise<AttendanceRecordHistory[]> {
  const body = attendanceHistoryResponseSchema.parse(
    await request(`${attendancePath(semesterId, occurrenceId)}/history`, {
      signal: signal ?? null,
    }),
  );
  return body.history;
}

export async function updateAttendance(
  semesterId: string,
  occurrenceId: string,
  patch: AttendancePatch,
): Promise<AttendanceRecord> {
  const parsed = attendancePatchSchema.parse(patch);
  const body = singleResponseSchema.parse(
    await request(attendancePath(semesterId, occurrenceId), {
      method: "PATCH",
      body: JSON.stringify(parsed),
    }),
  );
  return body.record;
}
