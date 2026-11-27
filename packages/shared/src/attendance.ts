import { z } from "zod";

/**
 * The stored attendance statuses. Only these three values are persisted.
 * "Pending/unmarked" is represented by the absence of a row, and
 * "not-held" is represented by the occurrence's `cancelled` status.
 */
export const ATTENDANCE_STATUSES = ["present", "absent", "excused"] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);

/** A calendar date (D024), never an instant. */
const calendarDateSchema = z.iso.date();

/** A wall-clock time (D034), never an instant. */
const _wallClockTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 09:00.");

const noteSchema = z
  .string()
  .trim()
  .min(1, "Note must not be blank.")
  .max(200, "Note must be 200 characters or fewer.");

/**
 * Fields a caller supplies when creating an attendance record.
 * `occurrenceId` identifies the dated class; status and optional note
 * are the only user-settable values.
 */
export const attendanceRecordFieldsSchema = z.object({
  occurrenceId: z.uuid(),
  status: attendanceStatusSchema,
  note: noteSchema.nullable().default(null),
});

export type AttendanceRecordFields = z.infer<
  typeof attendanceRecordFieldsSchema
>;

/** Payload accepted when creating an attendance record. */
export const createAttendanceInputSchema = attendanceRecordFieldsSchema;

export type CreateAttendanceInput = z.infer<typeof createAttendanceInputSchema>;

/** Payload accepted when editing an attendance record. */
export const attendancePatchSchema = z.object({
  status: attendanceStatusSchema.optional(),
  note: noteSchema.nullable().optional(),
});

export type AttendancePatch = z.infer<typeof attendancePatchSchema>;

/** Identifier format for an attendance record. */
export const attendanceIdSchema = z.uuid();

/** An attendance record as stored and returned by the API. */
export const attendanceRecordSchema = z.object({
  id: attendanceIdSchema,
  occurrenceId: z.uuid(),
  semesterId: z.uuid(),
  userId: z.string().min(1),
  status: attendanceStatusSchema,
  markedAt: z.iso.datetime(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type AttendanceRecord = z.infer<typeof attendanceRecordSchema>;

/** An append-only history entry as stored and returned by the API. */
export const attendanceRecordHistorySchema = z.object({
  id: z.uuid(),
  attendanceRecordId: z.uuid(),
  semesterId: z.uuid(),
  userId: z.string().min(1),
  actorUserId: z.string().min(1),
  previousStatus: attendanceStatusSchema.nullable(),
  previousNote: z.string().nullable(),
  newStatus: attendanceStatusSchema,
  newNote: z.string().nullable(),
  changedAt: z.iso.datetime(),
});

export type AttendanceRecordHistory = z.infer<
  typeof attendanceRecordHistorySchema
>;

/** Response envelope for one occurrence's append-only attendance history. */
export const attendanceHistoryResponseSchema = z.object({
  history: z.array(attendanceRecordHistorySchema),
});

export type AttendanceHistoryResponse = z.infer<
  typeof attendanceHistoryResponseSchema
>;

/** Range filter for listing attendance records. */
export const attendanceListFilterSchema = z.object({
  fromDate: calendarDateSchema.optional(),
  toDate: calendarDateSchema.optional(),
  status: attendanceStatusSchema.optional(),
});

export type AttendanceListFilter = z.infer<typeof attendanceListFilterSchema>;
