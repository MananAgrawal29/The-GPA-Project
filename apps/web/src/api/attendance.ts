import { z } from "zod";
import {
  attendancePatchSchema,
  attendanceRecordSchema,
  createAttendanceInputSchema,
  type AttendancePatch,
  type AttendanceRecord,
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
