import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DayException,
  DayExceptionSlot,
  Semester,
  Subject,
  ClassOccurrence,
  AttendanceRecord,
  AttendanceRecordHistory,
  AttendanceStatus,
  AttendanceSummary,
} from "@gpa/shared";
import CalendarPage from "./CalendarPage";

/**
 * Browser-side tests for the date-exception calendar.
 *
 * `fetch` is stubbed with a small in-memory API, so these cover the
 * requests and rendering the page controls. They do not exercise the
 * Express API, PostgreSQL, or a real Clerk session; those boundaries are
 * covered by the API suite and documented limitations.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function errorBody(
  code: string,
  message: string,
  issues?: readonly { path: string; message: string }[],
): unknown {
  return {
    error: { code, message, ...(issues === undefined ? {} : { issues }) },
  };
}

function errorResponse(
  code: string,
  message: string,
  issues?: readonly { path: string; message: string }[],
  status = 422,
): Response {
  return jsonResponse(errorBody(code, message, issues), status);
}

function makeSemester(overrides: Partial<Semester> = {}): Semester {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Semester 1",
    academicYear: "2026-27",
    startDate: "2026-07-01",
    endDate: "2026-12-15",
    status: "active",
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeSubject(
  semesterId: string,
  name: string,
  overrides: Partial<Subject> = {},
): Subject {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    semesterId,
    name,
    createdAt: "2026-11-05T10:00:00.000Z",
    updatedAt: "2026-11-05T10:00:00.000Z",
    ...overrides,
  };
}

function makeDayException(
  semesterId: string,
  overrides: Partial<DayException> = {},
): DayException {
  return {
    id: "00000000-0000-4000-8000-000000000301",
    semesterId,
    userId: "user_test",
    date: overrides.date ?? "2026-10-15",
    kind: overrides.kind ?? "holiday",
    reason: overrides.reason ?? null,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeDayExceptionSlot(
  exceptionId: string,
  semesterId: string,
  subjectId: string,
  overrides: Partial<DayExceptionSlot> = {},
): DayExceptionSlot {
  return {
    id: "00000000-0000-4000-8000-000000000401",
    exceptionId,
    semesterId,
    userId: "user_test",
    subjectId,
    startTime: overrides.startTime ?? "10:00",
    endTime: overrides.endTime ?? "11:00",
    room: overrides.room ?? null,
    classType: (overrides.classType ?? "lecture") as
      "lecture" | "practical" | "tutorial" | "other",
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

interface FakeApiOptions {
  readonly semesters?: readonly Semester[];
  readonly exceptions?: readonly DayException[];
  readonly slots?: readonly DayExceptionSlot[];
  readonly subjects?: readonly Subject[];
  readonly failSemesters?: Response;
  readonly failExceptions?: Response;
  readonly failSlots?: Response;
  readonly failSubjects?: Response;
  readonly failCreateException?: Response;
  readonly failCreateSlot?: Response;
  readonly failUpdateException?: Response;
  readonly failUpdateSlot?: Response;
  readonly failDeleteException?: Response;
  readonly failDeleteSlot?: Response;
  readonly occurrences?: readonly ClassOccurrence[];
  readonly failOccurrences?: Response;
  readonly failGenerateOccurrences?: Response;
  readonly attendance?: readonly AttendanceRecord[];
  readonly history?: Readonly<
    Record<string, readonly AttendanceRecordHistory[]>
  >;
  readonly summary?: AttendanceSummary;
  readonly failSummary?: Response;
  readonly failAttendance?: Response;
  readonly failCreateAttendance?: Response;
  readonly failUpdateAttendance?: Response;
}

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

function installFakeApi(options: FakeApiOptions = {}) {
  const calls: RecordedCall[] = [];
  const semesters = [...(options.semesters ?? [])];
  const exceptions = [...(options.exceptions ?? [])];
  let slots = [...(options.slots ?? [])];
  const subjects = [...(options.subjects ?? [])];
  const attendance = [...(options.attendance ?? [])];
  const history = new Map<string, AttendanceRecordHistory[]>(
    Object.entries(options.history ?? {}).map(([occurrenceId, entries]) => [
      occurrenceId,
      [...entries],
    ]),
  );

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body: unknown =
        init?.body === undefined
          ? undefined
          : (JSON.parse(String(init.body)) as unknown);

      calls.push({ url, method, body });

      if (url === "/semesters") {
        if (options.failSemesters !== undefined) {
          return options.failSemesters;
        }
        return jsonResponse({ semesters });
      }

      const exceptionsListMatch = /^\/semesters\/([^/]+)\/day-exceptions$/.exec(
        url,
      );

      if (exceptionsListMatch !== null) {
        const semesterId = decodeURIComponent(exceptionsListMatch[1] ?? "");

        if (method === "GET") {
          if (options.failExceptions !== undefined) {
            return options.failExceptions;
          }
          return jsonResponse({
            exceptions: exceptions.filter(
              (exc) => exc.semesterId === semesterId,
            ),
          });
        }

        if (method === "POST") {
          if (options.failCreateException !== undefined) {
            return options.failCreateException;
          }

          const inputBody = body as
            | {
                readonly date?: string;
                readonly kind?: string;
                readonly reason?: string | null;
              }
            | undefined;

          const created: DayException = makeDayException(semesterId, {
            id: crypto.randomUUID(),
            date: inputBody?.date ?? "2026-10-15",
            kind: (inputBody?.kind ?? "holiday") as
              "holiday" | "special_schedule",
            reason: inputBody?.reason ?? null,
          });

          exceptions.push(created);

          return jsonResponse({ exception: created }, 201);
        }

        return jsonResponse(
          errorBody(
            "unexpected_request",
            `Unexpected request: ${method} ${url}`,
          ),
          500,
        );
      }

      const exceptionMatch =
        /^\/semesters\/([^/]+)\/day-exceptions\/([^/]+)$/.exec(url);

      if (exceptionMatch !== null) {
        const semesterId = decodeURIComponent(exceptionMatch[1] ?? "");
        const exceptionId = decodeURIComponent(exceptionMatch[2] ?? "");
        const index = exceptions.findIndex(
          (exc) => exc.id === exceptionId && exc.semesterId === semesterId,
        );
        const existing = exceptions[index];

        if (method === "GET") {
          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "day_exception_not_found",
                "That day exception does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }
          return jsonResponse({ exception: existing });
        }

        if (method === "PATCH") {
          if (options.failUpdateException !== undefined) {
            return options.failUpdateException;
          }

          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "day_exception_not_found",
                "That day exception does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }

          const inputBody = body as
            | {
                readonly date?: string;
                readonly kind?: string;
                readonly reason?: string | null;
              }
            | undefined;

          const updated: DayException = {
            ...existing,
            ...(inputBody?.date !== undefined ? { date: inputBody.date } : {}),
            ...(inputBody?.kind !== undefined
              ? { kind: inputBody.kind as "holiday" | "special_schedule" }
              : {}),
            ...(inputBody?.reason !== undefined
              ? { reason: inputBody.reason }
              : {}),
            updatedAt: "2026-11-06T10:00:00.000Z",
          };

          exceptions[index] = updated;

          return jsonResponse({ exception: updated });
        }

        if (method === "DELETE") {
          if (options.failDeleteException !== undefined) {
            return options.failDeleteException;
          }

          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "day_exception_not_found",
                "That day exception does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }

          // Check for dependent slots
          const hasSlots = slots.some(
            (slot) => slot.exceptionId === exceptionId,
          );
          if (hasSlots) {
            return jsonResponse(
              errorBody(
                "day_exception_conflict",
                "Cannot delete exception with dependent slots.",
              ),
              409,
            );
          }

          exceptions.splice(index, 1);

          return jsonResponse(null, 204);
        }

        return jsonResponse(
          errorBody(
            "unexpected_request",
            `Unexpected request: ${method} ${url}`,
          ),
          500,
        );
      }

      const slotsListMatch =
        /^\/semesters\/([^/]+)\/day-exceptions\/([^/]+)\/slots$/.exec(url);

      if (slotsListMatch !== null) {
        const semesterId = decodeURIComponent(slotsListMatch[1] ?? "");
        const exceptionId = decodeURIComponent(slotsListMatch[2] ?? "");

        if (method === "GET") {
          if (options.failSlots !== undefined) {
            return options.failSlots;
          }
          return jsonResponse({
            slots: slots.filter(
              (slot) =>
                slot.exceptionId === exceptionId &&
                slot.semesterId === semesterId,
            ),
          });
        }

        if (method === "POST") {
          if (options.failCreateSlot !== undefined) {
            return options.failCreateSlot;
          }

          const inputBody = body as
            | {
                readonly exceptionId?: string;
                readonly subjectId?: string;
                readonly startTime?: string;
                readonly endTime?: string;
                readonly room?: string | null;
                readonly classType?: string;
              }
            | undefined;

          // Check if parent exception is a holiday
          const parentExc = exceptions.find(
            (exc) => exc.id === exceptionId && exc.semesterId === semesterId,
          );
          if (parentExc !== undefined && parentExc.kind === "holiday") {
            return jsonResponse(
              errorBody(
                "day_exception_slot_holiday_conflict",
                "A holiday exception cannot have class slots. This violates the invariant that holidays are class-free days.",
              ),
              422,
            );
          }

          // Check for overlapping slots
          const newStart = inputBody?.startTime ?? "";
          const newEnd = inputBody?.endTime ?? "";
          const hasOverlap = slots.some(
            (slot) =>
              slot.exceptionId === exceptionId &&
              slot.startTime < newEnd &&
              slot.endTime > newStart,
          );
          if (hasOverlap) {
            return jsonResponse(
              errorBody(
                "day_exception_slot_overlap",
                "Slots within the same date exception cannot overlap.",
                [{ path: "startTime", message: "Overlaps with existing slot" }],
              ),
              409,
            );
          }

          const created: DayExceptionSlot = makeDayExceptionSlot(
            exceptionId,
            semesterId,
            inputBody?.subjectId ?? "00000000-0000-4000-8000-000000000101",
            {
              id: crypto.randomUUID(),
              startTime: inputBody?.startTime ?? "10:00",
              endTime: inputBody?.endTime ?? "11:00",
              room: inputBody?.room ?? null,
              classType: (inputBody?.classType ?? "lecture") as
                "lecture" | "practical" | "tutorial" | "other",
            },
          );

          slots.push(created);

          return jsonResponse({ slot: created }, 201);
        }

        return jsonResponse(
          errorBody(
            "unexpected_request",
            `Unexpected request: ${method} ${url}`,
          ),
          500,
        );
      }

      const slotMatch =
        /^\/semesters\/([^/]+)\/day-exceptions\/([^/]+)\/slots\/([^/]+)$/.exec(
          url,
        );

      if (slotMatch !== null) {
        const semesterId = decodeURIComponent(slotMatch[1] ?? "");
        const exceptionId = decodeURIComponent(slotMatch[2] ?? "");
        const slotId = decodeURIComponent(slotMatch[3] ?? "");
        const index = slots.findIndex(
          (slot) =>
            slot.id === slotId &&
            slot.exceptionId === exceptionId &&
            slot.semesterId === semesterId,
        );
        const existing = slots[index];

        if (method === "GET") {
          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "day_exception_slot_not_found",
                "That day exception slot does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }
          return jsonResponse({ slot: existing });
        }

        if (method === "PATCH") {
          if (options.failUpdateSlot !== undefined) {
            return options.failUpdateSlot;
          }

          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "day_exception_slot_not_found",
                "That day exception slot does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }

          const inputBody = body as
            | {
                readonly subjectId?: string;
                readonly startTime?: string;
                readonly endTime?: string;
                readonly room?: string | null;
                readonly classType?: string;
              }
            | undefined;

          // Check for overlaps with other slots in the same exception
          if (
            inputBody?.startTime !== undefined ||
            inputBody?.endTime !== undefined
          ) {
            const newStart = inputBody?.startTime ?? existing.startTime;
            const newEnd = inputBody?.endTime ?? existing.endTime;
            const hasOverlap = slots.some(
              (slot) =>
                slot.exceptionId === exceptionId &&
                slot.id !== slotId &&
                slot.startTime < newEnd &&
                slot.endTime > newStart,
            );
            if (hasOverlap) {
              return jsonResponse(
                errorBody(
                  "day_exception_slot_overlap",
                  "Slots within the same date exception cannot overlap.",
                  [
                    {
                      path: "startTime",
                      message: "Overlaps with existing slot",
                    },
                  ],
                ),
                409,
              );
            }
          }

          // Validate subject if changed
          if (
            inputBody?.subjectId !== undefined &&
            inputBody.subjectId !== existing.subjectId
          ) {
            const subject = subjects.find(
              (sub) =>
                sub.id === inputBody.subjectId && sub.semesterId === semesterId,
            );
            if (!subject) {
              return jsonResponse(
                errorBody(
                  "day_exception_slot_ownership",
                  "That semester or subject does not exist, or it belongs to someone else.",
                ),
                404,
              );
            }
          }

          const updated: DayExceptionSlot = {
            ...existing,
            ...(inputBody?.subjectId !== undefined
              ? { subjectId: inputBody.subjectId }
              : {}),
            ...(inputBody?.startTime !== undefined
              ? { startTime: inputBody.startTime }
              : {}),
            ...(inputBody?.endTime !== undefined
              ? { endTime: inputBody.endTime }
              : {}),
            ...(inputBody?.room !== undefined ? { room: inputBody.room } : {}),
            ...(inputBody?.classType !== undefined
              ? {
                  classType: inputBody.classType as
                    "lecture" | "practical" | "tutorial" | "other",
                }
              : {}),
            updatedAt: "2026-11-06T10:00:00.000Z",
          };

          slots[index] = updated;

          return jsonResponse({ slot: updated });
        }

        if (method === "DELETE") {
          if (options.failDeleteSlot !== undefined) {
            return options.failDeleteSlot;
          }

          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "day_exception_slot_not_found",
                "That day exception slot does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }

          slots.splice(index, 1);

          return jsonResponse(null, 204);
        }

        return jsonResponse(
          errorBody(
            "unexpected_request",
            `Unexpected request: ${method} ${url}`,
          ),
          500,
        );
      }

      const occurrencesGenerateMatch =
        /^\/semesters\/([^/]+)\/class-occurrences\/generate$/.exec(url);

      if (occurrencesGenerateMatch !== null && method === "POST") {
        const semesterId = decodeURIComponent(
          occurrencesGenerateMatch[1] ?? "",
        );

        if (options.failGenerateOccurrences !== undefined) {
          return options.failGenerateOccurrences;
        }

        return jsonResponse({
          occurrences: (options.occurrences ?? []).filter(
            (occurrence) => occurrence.semesterId === semesterId,
          ),
        });
      }

      const occurrencesListMatch =
        /^\/semesters\/([^/]+)\/class-occurrences(?:\?.*)?$/.exec(url);

      if (occurrencesListMatch !== null) {
        const semesterId = decodeURIComponent(occurrencesListMatch[1] ?? "");

        if (method === "GET") {
          if (options.failOccurrences !== undefined) {
            return options.failOccurrences;
          }

          return jsonResponse({
            occurrences: (options.occurrences ?? []).filter(
              (occurrence) => occurrence.semesterId === semesterId,
            ),
          });
        }

        if (method === "POST" && url.endsWith("/generate")) {
          if (options.failGenerateOccurrences !== undefined) {
            return options.failGenerateOccurrences;
          }

          return jsonResponse({
            occurrences: (options.occurrences ?? []).filter(
              (occurrence) => occurrence.semesterId === semesterId,
            ),
          });
        }
      }

      const attendanceSummaryMatch =
        /^\/semesters\/([^/]+)\/attendance\/summary(?:\?.*)?$/.exec(url);

      if (attendanceSummaryMatch !== null && method === "GET") {
        const semesterId = decodeURIComponent(attendanceSummaryMatch[1] ?? "");

        if (options.failSummary !== undefined) {
          return options.failSummary;
        }

        return jsonResponse({
          summary: options.summary ?? makeEmptySummary(semesterId),
        });
      }

      const attendanceHistoryMatch =
        /^\/semesters\/([^/]+)\/attendance\/([^/]+)\/history$/.exec(url);

      if (attendanceHistoryMatch !== null && method === "GET") {
        const semesterId = decodeURIComponent(attendanceHistoryMatch[1] ?? "");
        const occurrenceId = decodeURIComponent(
          attendanceHistoryMatch[2] ?? "",
        );
        // Mirrors the API: an occurrence id is only valid inside its own
        // semester, so a mismatched pair is a 404 rather than empty history.
        const occurrence = (options.occurrences ?? []).find(
          (candidate) =>
            candidate.id === occurrenceId &&
            candidate.semesterId === semesterId,
        );

        if (occurrence === undefined) {
          return errorResponse(
            "class_occurrence_not_found",
            "That class occurrence does not exist, or it belongs to someone else.",
            undefined,
            404,
          );
        }

        return jsonResponse({ history: history.get(occurrenceId) ?? [] });
      }

      const attendanceListMatch =
        /^\/semesters\/([^/]+)\/attendance(?:\?.*)?$/.exec(url);

      if (attendanceListMatch !== null) {
        const semesterId = decodeURIComponent(attendanceListMatch[1] ?? "");

        if (method === "GET") {
          if (options.failAttendance !== undefined) {
            return options.failAttendance;
          }

          const params = new URL(url, "http://localhost").searchParams;
          const from = params.get("from");
          const to = params.get("to");

          const filtered = attendance.filter((record) => {
            if (record.semesterId !== semesterId) return false;
            // Occurrence date not in record; tests filter by occurrence date via occurrences.
            // Keep all records for the semester when no date filter.
            return true;
          });

          // Date filtering: records don't carry date; keep all for simplicity.
          void from;
          void to;

          return jsonResponse({ records: filtered });
        }

        if (method === "POST") {
          if (options.failCreateAttendance !== undefined) {
            return options.failCreateAttendance;
          }

          const inputBody = body as
            | {
                readonly occurrenceId?: string;
                readonly status?: AttendanceStatus;
                readonly note?: string | null;
              }
            | undefined;

          const created: AttendanceRecord = makeAttendanceRecord(
            inputBody?.occurrenceId ?? "",
            {
              id: crypto.randomUUID(),
              semesterId,
              status: inputBody?.status ?? "present",
              note: inputBody?.note ?? null,
            },
          );

          attendance.push(created);

          history.set(created.occurrenceId, [
            ...(history.get(created.occurrenceId) ?? []),
            {
              id: crypto.randomUUID(),
              attendanceRecordId: created.id,
              semesterId,
              userId: created.userId,
              actorUserId: created.userId,
              previousStatus: null,
              previousNote: null,
              newStatus: created.status,
              newNote: created.note,
              changedAt: "2026-11-24T09:20:00.000Z",
            },
          ]);

          return jsonResponse({ record: created }, 201);
        }

        return jsonResponse(
          errorBody(
            "unexpected_request",
            `Unexpected request: ${method} ${url}`,
          ),
          500,
        );
      }

      const attendancePatchMatch =
        /^\/semesters\/([^/]+)\/attendance\/([^/]+)$/.exec(url);

      if (attendancePatchMatch !== null) {
        const semesterId = decodeURIComponent(attendancePatchMatch[1] ?? "");
        const occurrenceId = decodeURIComponent(attendancePatchMatch[2] ?? "");

        if (method === "PATCH") {
          if (options.failUpdateAttendance !== undefined) {
            return options.failUpdateAttendance;
          }

          const index = attendance.findIndex(
            (record) =>
              record.semesterId === semesterId &&
              record.occurrenceId === occurrenceId,
          );
          const existing = attendance[index];

          if (existing === undefined) {
            return jsonResponse(
              errorBody(
                "class_occurrence_not_found",
                "That class occurrence does not exist, or it belongs to someone else.",
              ),
              404,
            );
          }

          const inputBody = body as
            | {
                readonly status?: AttendanceStatus;
                readonly note?: string | null;
              }
            | undefined;

          const updated: AttendanceRecord = {
            ...existing,
            ...(inputBody?.status !== undefined
              ? { status: inputBody.status }
              : {}),
            ...(inputBody?.note !== undefined ? { note: inputBody.note } : {}),
            updatedAt: "2026-11-22T10:00:00.000Z",
          };

          attendance[index] = updated;

          // Mirrors the API: a no-op edit writes no history row.
          if (
            existing.status !== updated.status ||
            existing.note !== updated.note
          ) {
            history.set(occurrenceId, [
              ...(history.get(occurrenceId) ?? []),
              {
                id: crypto.randomUUID(),
                attendanceRecordId: updated.id,
                semesterId,
                userId: updated.userId,
                actorUserId: updated.userId,
                previousStatus: existing.status,
                previousNote: existing.note,
                newStatus: updated.status,
                newNote: updated.note,
                changedAt: "2026-11-26T16:15:00.000Z",
              },
            ]);
          }

          return jsonResponse({ record: updated });
        }

        return jsonResponse(
          errorBody(
            "unexpected_request",
            `Unexpected request: ${method} ${url}`,
          ),
          500,
        );
      }

      const subjectsMatch = /^\/semesters\/([^/]+)\/subjects$/.exec(url);

      if (subjectsMatch !== null) {
        const semesterId = decodeURIComponent(subjectsMatch[1] ?? "");

        if (method === "GET") {
          if (options.failSubjects !== undefined) {
            return options.failSubjects;
          }
          return jsonResponse({
            subjects: subjects.filter(
              (subject) => subject.semesterId === semesterId,
            ),
          });
        }
      }

      return jsonResponse(
        errorBody("unexpected_request", `Unexpected request: ${method} ${url}`),
        500,
      );
    },
  );

  vi.stubGlobal("fetch", fetchMock);

  return {
    calls,
    setSlots: (next: readonly DayExceptionSlot[]) => {
      slots = [...next];
    },
    setExceptions: (next: readonly DayException[]) => {
      exceptions.length = 0;
      exceptions.push(...next);
    },
  };
}

function renderCalendar(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/calendar" element={<CalendarPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function monthLabel(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

/**
 * The page opens on the month containing the browser's current date, and its
 * Prev/Next controls are the only way to change it. A fixture dated in another
 * month therefore has to be reached through those real controls instead of
 * assuming which month a run starts in.
 */
/** The calendar's month heading, which is not the page's only level-2 heading. */
function monthHeadingText(): string {
  const heading = screen
    .getAllByRole("heading", { level: 2 })
    .map((node) => node.textContent ?? "")
    .find((text) => MONTH_NAMES.some((name) => text.startsWith(`${name} `)));

  if (heading === undefined) {
    throw new Error("No month heading is rendered.");
  }

  return heading;
}

async function showMonthOf(dateIso: string): Promise<void> {
  const target = new Date(`${dateIso}T00:00:00`);
  const shown = monthHeadingText();
  const [shownMonth = "", shownYear = ""] = shown.split(" ");
  const shownIndex =
    Number(shownYear) * 12 +
    MONTH_NAMES.indexOf(shownMonth as (typeof MONTH_NAMES)[number]);
  const targetIndex = target.getFullYear() * 12 + target.getMonth();
  const offset = targetIndex - shownIndex;

  if (offset !== 0) {
    const direction = offset < 0 ? /Prev/ : /Next/;

    for (let index = 0; index < Math.abs(offset); index += 1) {
      fireEvent.click(screen.getByRole("button", { name: direction }));
    }
  }

  const expected = `Calendar for ${monthLabel(target)}`;

  await waitFor(() =>
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe(expected),
  );
}

const SEMESTER_ONE = makeSemester({
  id: "00000000-0000-4000-8000-000000000001",
  name: "Semester 1",
  academicYear: "2026-27",
  startDate: "2026-09-01",
  endDate: "2026-12-20",
  status: "active",
});

const SEMESTER_TWO = makeSemester({
  id: "00000000-0000-4000-8000-000000000002",
  name: "Semester 2",
  startDate: "2026-01-15",
  endDate: "2026-05-15",
  status: "setup",
});

const PHYSICS = makeSubject(SEMESTER_ONE.id, "Physics", {
  id: "00000000-0000-4000-8000-000000000101",
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("calendar page", () => {
  it("shows a loading state before semesters arrive", async () => {
    let resolveSemesters: ((value: Response) => void) | undefined;

    const fetchMock = vi.fn((input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);

      if (url === "/semesters") {
        return new Promise<Response>((resolve) => {
          resolveSemesters = resolve;
        });
      }

      if (url === `/semesters/${SEMESTER_ONE.id}/day-exceptions`) {
        return Promise.resolve(jsonResponse({ exceptions: [] }));
      }

      if (url === `/semesters/${SEMESTER_ONE.id}/subjects`) {
        return Promise.resolve(jsonResponse({ subjects: [] }));
      }

      return Promise.resolve(
        jsonResponse(
          errorBody("unexpected_request", "Unexpected request"),
          500,
        ),
      );
    });

    vi.stubGlobal("fetch", fetchMock);
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    expect(await screen.findByText("Loading semesters…")).toBeTruthy();
    await waitFor(() => expect(resolveSemesters).toBeTypeOf("function"));

    resolveSemesters?.(
      jsonResponse({
        semesters: [
          makeSemester({
            id: "00000000-0000-4000-8000-000000000311",
            name: "Test",
            academicYear: "2026-27",
            startDate: "2026-01-01",
            endDate: "2026-06-30",
            status: "active",
          }),
        ],
      }),
    );
  });

  it("shows an empty calendar when there are no exceptions", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    expect(screen.getByText("Semester 1")).toBeTruthy();
  });

  it("displays a holiday on the calendar", async () => {
    const holiday = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000303",
      date: "2026-10-14",
      kind: "holiday",
      reason: "Fall Break",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [holiday],
      subjects: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(holiday.date);

    const holidayBadge = await screen.findByText("Holiday");
    expect(holidayBadge.closest("div[role='gridcell']")).not.toBeNull();
    expect(screen.getByText("Fall Break")).toBeTruthy();
  });

  it("displays a special schedule on the calendar", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000302",
      date: "2026-10-20",
      kind: "special_schedule",
      reason: "Exam Day",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [special],
      subjects: [PHYSICS],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    const specialBadge = await screen.findByText("Special Schedule");
    expect(specialBadge.closest("div[role='gridcell']")).not.toBeNull();
  });

  it("creates a holiday exception", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf("2026-10-31");

    fireEvent.click(screen.getByRole("button", { name: "Add Exception" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Exception" });

    fireEvent.change(within(dialog).getByLabelText("Date"), {
      target: { value: "2026-10-31" },
    });
    fireEvent.change(within(dialog).getByLabelText("Type"), {
      target: { value: "holiday" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Halloween" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add Exception" }),
    );

    expect(await screen.findByText("Exception was added.")).toBeTruthy();
    expect(await screen.findByText("Halloween")).toBeTruthy();
    expect(screen.getByText("Holiday")).toBeTruthy();
  });

  it("creates a special_schedule exception", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf("2026-11-01");

    fireEvent.click(screen.getByRole("button", { name: "Add Exception" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Exception" });

    fireEvent.change(within(dialog).getByLabelText("Date"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.change(within(dialog).getByLabelText("Type"), {
      target: { value: "special_schedule" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add Exception" }),
    );

    expect(await screen.findByText("Exception was added.")).toBeTruthy();
    expect(await screen.findByText("Special Schedule")).toBeTruthy();
  });

  it("rejects an exception date outside semester bounds", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [],
      failCreateException: errorResponse(
        "day_exception_date_bounds",
        "The exception date must fall within the semester's active range.",
      ),
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");

    fireEvent.click(screen.getByRole("button", { name: "Add Exception" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Exception" });

    fireEvent.change(within(dialog).getByLabelText("Date"), {
      target: { value: "2026-08-01" },
    });
    fireEvent.change(within(dialog).getByLabelText("Type"), {
      target: { value: "holiday" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add Exception" }),
    );

    expect(
      await screen.findByText(
        "The exception date must fall within the semester's active range.",
      ),
    ).toBeTruthy();
  });

  it("prevents duplicate exceptions on the same date", async () => {
    const existing = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000306",
      date: "2026-10-15",
      kind: "holiday",
    });

    const failCreateExceptionResponse = errorResponse(
      "validation_failed",
      "Some of those details are not valid.",
      [
        {
          path: "date",
          message: "An exception already exists for this semester date.",
        },
      ],
      422,
    );

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [existing],
      failCreateException: failCreateExceptionResponse,
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");

    fireEvent.click(screen.getByRole("button", { name: "Add Exception" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Exception" });

    fireEvent.change(within(dialog).getByLabelText("Date"), {
      target: { value: "2026-10-15" },
    });
    fireEvent.change(within(dialog).getByLabelText("Type"), {
      target: { value: "holiday" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add Exception" }),
    );

    expect(
      await screen.findByText(
        "An exception already exists for this semester date.",
      ),
    ).toBeTruthy();
  });

  it("rejects creating a slot under a holiday exception", async () => {
    const holiday = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000304",
      date: "2026-10-14",
      kind: "holiday",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [holiday],
      subjects: [PHYSICS],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf(holiday.date);

    // The detail panel for a holiday offers no way to add a class slot.
    fireEvent.click(await screen.findByText("Holiday"));

    expect(
      await screen.findByText("Holiday — no classes scheduled for this date."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Slot" })).toBeNull();
  });

  it("shows the weekday of a date-only value without timezone drift", async () => {
    const holiday = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000306",
      date: "2026-11-10",
      kind: "holiday",
    });

    installFakeApi({ semesters: [SEMESTER_ONE], exceptions: [holiday] });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf(holiday.date);

    fireEvent.click(await screen.findByText("Holiday"));

    // 2026-11-10 is a Tuesday. Parsing it as an instant shifts the weekday
    // onto the previous day west of UTC, which is what D034 forbids.
    expect(await screen.findByText("Tuesday")).toBeTruthy();
  });

  it("creates a slot for a special schedule", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000305",
      date: "2026-10-20",
      kind: "special_schedule",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [special],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    fireEvent.click(await screen.findByText("Special Schedule"));
    fireEvent.click(await screen.findByRole("button", { name: "Add Slot" }));

    const dialog = await screen.findByRole("dialog", { name: "Add Slot" });

    expect(within(dialog).getByLabelText("Subject")).toBeTruthy();
    expect(within(dialog).getByLabelText("Start time")).toBeTruthy();
  });

  it("rejects overlapping slots in the same exception", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000305",
      date: "2026-10-20",
      kind: "special_schedule",
    });

    const existingSlot = makeDayExceptionSlot(
      "00000000-0000-4000-8000-000000000305",
      SEMESTER_ONE.id,
      PHYSICS.id,
      {
        id: "00000000-0000-4000-8000-000000000401",
        startTime: "10:00",
        endTime: "11:00",
        subjectId: PHYSICS.id,
      },
    );

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [special],
      slots: [existingSlot],
      failCreateSlot: errorResponse(
        "day_exception_slot_overlap",
        "Slots within the same date exception cannot overlap.",
        undefined,
        409,
      ),
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    fireEvent.click(await screen.findByText("Special Schedule"));
    fireEvent.click(await screen.findByRole("button", { name: "Add Slot" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Slot" });

    fireEvent.change(within(dialog).getByLabelText("Subject"), {
      target: { value: PHYSICS.id },
    });
    fireEvent.change(within(dialog).getByLabelText("Start time"), {
      target: { value: "10:30" },
    });
    fireEvent.change(within(dialog).getByLabelText("End time"), {
      target: { value: "11:30" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Add Slot" }));

    expect(
      await screen.findByText(
        "Slots within the same date exception cannot overlap.",
      ),
    ).toBeTruthy();
    // The dialog stays open so the conflicting times can be corrected.
    expect(screen.getByRole("dialog", { name: "Add Slot" })).toBeTruthy();
  });

  it("allows adjacent slots", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000305",
      date: "2026-10-20",
      kind: "special_schedule",
    });

    const existingSlot = makeDayExceptionSlot(
      "00000000-0000-4000-8000-000000000305",
      SEMESTER_ONE.id,
      PHYSICS.id,
      {
        id: "00000000-0000-4000-8000-000000000401",
        startTime: "10:00",
        endTime: "11:00",
        subjectId: PHYSICS.id,
      },
    );

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [special],
      slots: [existingSlot],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    fireEvent.click(await screen.findByText("Special Schedule"));
    fireEvent.click(await screen.findByRole("button", { name: "Add Slot" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Slot" });

    fireEvent.change(within(dialog).getByLabelText("Subject"), {
      target: { value: PHYSICS.id },
    });
    fireEvent.change(within(dialog).getByLabelText("Start time"), {
      target: { value: "11:00" },
    });
    fireEvent.change(within(dialog).getByLabelText("End time"), {
      target: { value: "12:00" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Add Slot" }));

    expect(await screen.findByText("Slot was added.")).toBeTruthy();
    expect(await screen.findByText("11:00 – 12:00")).toBeTruthy();
    expect(screen.getByText("10:00 – 11:00")).toBeTruthy();
  });

  it("rejects slots with end time not after start time", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000305",
      date: "2026-10-20",
      kind: "special_schedule",
    });

    const failCreateSlotResponse = errorResponse(
      "validation_failed",
      "Some of those details are not valid.",
      [{ path: "endTime", message: "End time must be after start time." }],
      422,
    );

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [special],
      failCreateSlot: failCreateSlotResponse,
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    fireEvent.click(await screen.findByText("Special Schedule"));
    fireEvent.click(await screen.findByRole("button", { name: "Add Slot" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Slot" });

    fireEvent.change(within(dialog).getByLabelText("Subject"), {
      target: { value: PHYSICS.id },
    });
    fireEvent.change(within(dialog).getByLabelText("Start time"), {
      target: { value: "11:00" },
    });
    fireEvent.change(within(dialog).getByLabelText("End time"), {
      target: { value: "10:00" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Add Slot" }));

    expect(
      await screen.findByText("End time must be after start time."),
    ).toBeTruthy();
  });

  it("deletes an exception with confirmation dialog", async () => {
    const exception = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000308",
      date: "2026-10-15",
      kind: "holiday",
      reason: "Test Holiday",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [exception],
      subjects: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf(exception.date);

    fireEvent.click(await screen.findByText("Holiday"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete exception" }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Delete Exception",
    });
    expect(dialog.textContent).toContain("Test Holiday");

    // Cancel deletion
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("dialog", { name: "Delete Exception" }),
    ).toBeNull();

    // Open again and confirm
    fireEvent.click(screen.getByRole("button", { name: "Delete exception" }));
    const reopened = await screen.findByRole("dialog", {
      name: "Delete Exception",
    });

    fireEvent.click(
      within(reopened).getByRole("button", { name: "Delete Exception" }),
    );

    expect(await screen.findByText("Exception was removed.")).toBeTruthy();
    expect(screen.queryByText("Holiday")).toBeNull();
  });

  it("prevents deleting exception with slots", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000307",
      date: "2026-10-20",
      kind: "special_schedule",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [special],
      slots: [
        makeDayExceptionSlot(
          "00000000-0000-4000-8000-000000000307",
          SEMESTER_ONE.id,
          PHYSICS.id,
          {
            id: "00000000-0000-4000-8000-000000000401",
            startTime: "10:00",
            endTime: "11:00",
          },
        ),
      ],
      failDeleteException: errorResponse(
        "day_exception_conflict",
        "Cannot delete exception with dependent slots.",
        undefined,
        409,
      ),
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    fireEvent.click(await screen.findByText("Special Schedule"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete exception" }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Delete Exception",
    });
    expect(
      screen.getByText(
        "A special schedule can only be deleted once all of its class slots are deleted. Remove its slots first, then delete the exception.",
      ),
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Exception" }),
    );

    expect(
      await screen.findByText("Cannot delete exception with dependent slots."),
    ).toBeTruthy();
  });

  it("deletes a slot with confirmation dialog", async () => {
    const special = makeDayException(SEMESTER_ONE.id, {
      id: "00000000-0000-4000-8000-000000000305",
      date: "2026-10-20",
      kind: "special_schedule",
    });

    installFakeApi({
      semesters: [SEMESTER_ONE],
      subjects: [PHYSICS],
      exceptions: [special],
      slots: [
        makeDayExceptionSlot(
          "00000000-0000-4000-8000-000000000305",
          SEMESTER_ONE.id,
          PHYSICS.id,
          {
            id: "00000000-0000-4000-8000-000000000401",
            startTime: "10:00",
            endTime: "11:00",
          },
        ),
      ],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf(special.date);

    fireEvent.click(await screen.findByText("Special Schedule"));
    fireEvent.click(await screen.findByRole("button", { name: "Delete slot" }));

    const dialog = await screen.findByRole("dialog", { name: "Delete Slot" });
    expect(dialog.textContent).toContain(
      "Are you sure you want to delete this slot?",
    );

    // Cancel deletion
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Delete Slot" })).toBeNull();

    // Open again and confirm
    fireEvent.click(screen.getByRole("button", { name: "Delete slot" }));
    const reopened = await screen.findByRole("dialog", { name: "Delete Slot" });

    fireEvent.click(
      within(reopened).getByRole("button", { name: "Delete Slot" }),
    );

    expect(await screen.findByText("Slot was removed.")).toBeTruthy();
    expect(screen.queryByText(/10:00 – 11:00/)).toBeNull();
  });
});

function makeEmptySummary(semesterId: string): AttendanceSummary {
  return {
    semesterId,
    fromDate: "2026-07-01",
    toDate: "2026-12-15",
    asOfDate: "2026-11-26",
    generatedOnly: true,
    totals: {
      totalOccurrenceCount: 0,
      heldCount: 0,
      upcomingCount: 0,
      cancelledCount: 0,
      markedCount: 0,
      presentCount: 0,
      absentCount: 0,
      excusedCount: 0,
      unmarkedCount: 0,
      remainingPotentialCount: 0,
      markedCancelledCount: 0,
      attendancePercentage: null,
      excusedInclusivePercentage: null,
    },
    target: null,
    subjects: [],
  };
}

function makeAttendanceRecord(
  occurrenceId: string,
  overrides: Partial<AttendanceRecord> = {},
): AttendanceRecord {
  return {
    id: overrides.id ?? "00000000-0000-4000-8000-000000000601",
    semesterId: overrides.semesterId ?? SEMESTER_ONE.id,
    occurrenceId,
    userId: overrides.userId ?? "user_test",
    status: overrides.status ?? "present",
    markedAt: overrides.markedAt ?? "2026-07-01T00:00:00.000Z",
    note: overrides.note ?? null,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeClassOccurrence(
  overrides: Partial<ClassOccurrence> = {},
): ClassOccurrence {
  return {
    id: "00000000-0000-4000-8000-000000000501",
    semesterId: SEMESTER_ONE.id,
    subjectId: PHYSICS.id,
    sourceSlotId: null,
    sourceExceptionSlotId: null,
    date: overrides.date ?? "2026-10-15",
    startTime: "09:00",
    endTime: "10:00",
    room: null,
    classType: "lecture",
    status: "scheduled",
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("calendar page: dated classes", () => {
  it("displays dated classes on the calendar", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [makeClassOccurrence({ date: "2026-10-15" })],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf("2026-10-15");

    expect(await screen.findByText("1 dated class")).toBeTruthy();
  });

  it("generates dated classes on request", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [makeClassOccurrence({ date: "2026-10-15" })],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf("2026-10-15");

    fireEvent.click(
      screen.getByRole("button", { name: "Generate dated classes" }),
    );

    expect(
      await screen.findByText(/Generated or confirmed 1 dated class/),
    ).toBeTruthy();
    expect(await screen.findByText("1 dated class")).toBeTruthy();
  });

  it("shows an error state when dated classes cannot load", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [],
      failOccurrences: errorResponse(
        "unavailable",
        "Dated classes are unavailable",
        undefined,
        503,
      ),
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    expect(
      (await screen.findAllByText("Dated classes are unavailable")).length,
    ).toBeGreaterThan(0);
  });
});

describe("calendar page: stale dated classes", () => {
  it("clears stale dated-class badges while a semester switch is pending", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE, SEMESTER_TWO],
      exceptions: [],
      subjects: [],
      occurrences: [makeClassOccurrence({ date: "2026-10-15" })],
    });

    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;
    let resolveSecondOccurrences: ((response: Response) => void) | undefined;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (
          url.includes(SEMESTER_TWO.id) &&
          url.includes("/class-occurrences")
        ) {
          return new Promise<Response>((resolve) => {
            resolveSecondOccurrences = resolve;
          });
        }

        return baseFetch(input, init);
      }),
    );

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf("2026-10-15");
    expect(await screen.findByText("1 dated class")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Semester"), {
      target: { value: SEMESTER_TWO.id },
    });

    expect(screen.queryByText("1 dated class")).toBeNull();
    expect(screen.getByText("Loading dated classes…")).toBeTruthy();

    resolveSecondOccurrences?.(jsonResponse({ occurrences: [] }));

    await waitFor(() =>
      expect(screen.queryByText("Loading dated classes…")).toBeNull(),
    );
  });
});

describe("calendar page: attendance marking", () => {
  const OCCURRENCE_DATE = "2026-10-15";

  function renderWithOccurrence(attendance: AttendanceRecord[] = []) {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      attendance,
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    return occurrence;
  }

  async function openDayPanel() {
    await screen.findByText("Calendar");
    await showMonthOf(OCCURRENCE_DATE);
    const badge = await screen.findByText("1 dated class");
    const cell = badge.closest("[role='gridcell']") as HTMLElement;
    fireEvent.click(cell);
    await screen.findByText(OCCURRENCE_DATE);
    await waitFor(() => {
      expect(screen.queryByText("Loading attendance…")).toBeNull();
    });
  }

  it("shows Unmarked state for an unmarked occurrence", async () => {
    renderWithOccurrence();
    await openDayPanel();

    expect(await screen.findByText("Unmarked")).toBeTruthy();
  });

  it.each(["present", "absent", "excused"] as const)(
    "renders %s state correctly",
    async (status) => {
      const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
      installFakeApi({
        semesters: [SEMESTER_ONE],
        exceptions: [],
        subjects: [PHYSICS],
        occurrences: [occurrence],
        attendance: [makeAttendanceRecord(occurrence.id, { status })],
      });
      renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
      await openDayPanel();

      const label =
        status === "present"
          ? "Present"
          : status === "absent"
            ? "Absent"
            : "Excused";
      expect(await screen.findByText(label)).toBeTruthy();
    },
  );

  it("opens the day detail panel and marking modal", async () => {
    renderWithOccurrence();
    await openDayPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Mark" }));
    expect(await screen.findByText("Mark attendance")).toBeTruthy();
  });

  it("marks an unmarked occurrence and submits", async () => {
    renderWithOccurrence();
    await openDayPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Mark" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);

    fireEvent.click(dialog.getByRole("button", { name: "absent" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const call = (
        globalThis.fetch as unknown as {
          mock: { calls: Array<[unknown, unknown]> };
        }
      ).mock.calls.find(
        (c: unknown[]) =>
          String(c[0]).includes("/attendance") &&
          (c[1] as { method?: string } | undefined)?.method === "POST",
      );
      expect(call).toBeTruthy();
    });

    expect(await screen.findByText("Absent")).toBeTruthy();
  });

  it("refreshes the summary even when the follow-up attendance list fails", async () => {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      attendance: [],
    });

    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;
    let summaryRequests = 0;
    let failAttendanceList = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";

        if (url.includes("/attendance/summary")) {
          summaryRequests += 1;
        }

        if (method === "POST" && /\/attendance$/.test(url)) {
          failAttendanceList = true;
        }

        if (
          failAttendanceList &&
          method === "GET" &&
          /^\/semesters\/[^/]+\/attendance\?/.test(url)
        ) {
          return errorResponse(
            "unavailable",
            "Attendance is unavailable.",
            undefined,
            503,
          );
        }

        return baseFetch(input, init);
      }),
    );

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();
    summaryRequests = 0;

    fireEvent.click(await screen.findByRole("button", { name: "Mark" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Attendance is unavailable.")).toBeTruthy();

    await waitFor(() => expect(summaryRequests).toBeGreaterThan(0));
  });

  it("edits an existing attendance record", async () => {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    const record = makeAttendanceRecord(occurrence.id, {
      status: "present",
      note: "kept",
    });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      attendance: [record],
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);
    fireEvent.click(dialog.getByRole("button", { name: "absent" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const call = (
        globalThis.fetch as unknown as {
          mock: { calls: Array<[unknown, unknown]> };
        }
      ).mock.calls.find(
        (c: unknown[]) =>
          String(c[0]).includes("/attendance/") &&
          (c[1] as { method?: string } | undefined)?.method === "PATCH",
      );
      expect(call).toBeTruthy();
    });

    expect(await screen.findByText("Absent")).toBeTruthy();
  });

  it("preserves the note on a status-only correction", async () => {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    const record = makeAttendanceRecord(occurrence.id, {
      status: "present",
      note: "kept",
    });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      attendance: [record],
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);
    fireEvent.click(dialog.getByRole("button", { name: "absent" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const call = (
        globalThis.fetch as unknown as {
          mock: { calls: Array<[unknown, unknown]> };
        }
      ).mock.calls.find(
        (c: unknown[]) =>
          String(c[0]).includes("/attendance/") &&
          (c[1] as { method?: string } | undefined)?.method === "PATCH",
      );
      expect(call).toBeTruthy();
      const body = JSON.parse(
        String((call as [unknown, { body?: string }])[1]?.body),
      );
      expect(body.status).toBe("absent");
      expect(body.note).toBe("kept");
    });
  });

  it("edits and clears a note", async () => {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    const record = makeAttendanceRecord(occurrence.id, {
      status: "present",
      note: "kept",
    });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      attendance: [record],
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();

    // Edit note to a new value
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialogHeading2 = await screen.findByText("Mark attendance");
    let dialog = within(dialogHeading2.parentElement as HTMLElement);
    const textarea = dialog.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "updated note" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const call = (
        globalThis.fetch as unknown as {
          mock: { calls: Array<[unknown, unknown]> };
        }
      ).mock.calls.find(
        (c: unknown[]) =>
          String(c[0]).includes("/attendance/") &&
          (c[1] as { method?: string } | undefined)?.method === "PATCH",
      );
      expect(call).toBeTruthy();
      const body = JSON.parse(
        String((call as [unknown, { body?: string }])[1]?.body),
      );
      expect(body.note).toBe("updated note");
    });

    // Clear note
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    dialog = within(
      (await screen.findByText("Mark attendance")).parentElement as HTMLElement,
    );
    const textarea2 = dialog.getByRole("textbox");
    fireEvent.change(textarea2, { target: { value: "" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const calls = (
        globalThis.fetch as unknown as {
          mock: { calls: Array<[unknown, unknown]> };
        }
      ).mock.calls.filter(
        (c: unknown[]) =>
          String(c[0]).includes("/attendance/") &&
          (c[1] as { method?: string } | undefined)?.method === "PATCH",
      );
      const last = calls[calls.length - 1]!;
      const body = JSON.parse(
        String((last[1] as { body?: string } | undefined)?.body),
      );
      expect(body.note).toBeNull();
    });
  });

  it("disables marking for cancelled occurrences", async () => {
    const occurrence = makeClassOccurrence({
      date: OCCURRENCE_DATE,
      status: "cancelled",
    });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();

    const button = screen.getByRole("button", { name: "Mark" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows loading state while attendance loads", async () => {
    let resolveAttendance: ((value: Response) => void) | undefined;
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
    });

    const baseFetch = globalThis.fetch;

    // Override fetch to delay attendance response
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/attendance")) {
        return new Promise<Response>((resolve) => {
          resolveAttendance = resolve;
        });
      }
      return (
        baseFetch as unknown as (
          input: RequestInfo | URL,
          init?: RequestInit,
        ) => Response | Promise<Response>
      )(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf(OCCURRENCE_DATE);
    const badge = await screen.findByText("1 dated class");
    const cell = badge.closest("[role='gridcell']") as HTMLElement;
    fireEvent.click(cell);

    // Clicking sets loading true synchronously
    expect(await screen.findByText("Loading attendance…")).toBeTruthy();

    resolveAttendance?.(jsonResponse({ records: [] }));
    await waitFor(() =>
      expect(screen.queryByText("Loading attendance…")).toBeNull(),
    );
  });

  it("shows empty-day state when no occurrences", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [],
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf("2026-10-15");

    // Click a current-month day cell (skip faded out-of-month cells).
    const grid = screen.getByRole("grid");
    const cells = Array.from(
      grid.querySelectorAll("[role='gridcell']"),
    ) as HTMLElement[];
    const cell = cells.find((candidate) =>
      candidate.className.includes("bg-slate-900/40"),
    ) as HTMLElement;
    fireEvent.click(cell);

    expect(
      await screen.findByText("No dated classes on this day."),
    ).toBeTruthy();
  });

  it("presents API errors clearly", async () => {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      failCreateAttendance: errorResponse(
        "validation_failed",
        "Some of those details are not valid.",
        [{ path: "status", message: "Invalid status" }],
        422,
      ),
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();

    fireEvent.click(await screen.findByRole("button", { name: "Mark" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Some of those details are not valid."),
    ).toBeTruthy();
  });

  it("shows pending state while saving", async () => {
    let resolveCreate: ((value: Response) => void) | undefined;
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
    });

    // Override fetch to delay create response
    const baseFetch = globalThis.fetch;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/attendance") && init?.method === "POST") {
        return new Promise<Response>((resolve) => {
          resolveCreate = resolve;
        });
      }
      return (
        baseFetch as unknown as (
          input: RequestInfo | URL,
          init?: RequestInit,
        ) => Response | Promise<Response>
      )(input, init);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await openDayPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Mark" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "Saving…" })).toBeTruthy();
    const saveButton = screen.getByRole("button", { name: "Saving…" });
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);

    resolveCreate?.(
      jsonResponse(
        {
          record: makeAttendanceRecord(occurrence.id, { status: "present" }),
        },
        201,
      ),
    );

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Saving…" })).toBeNull(),
    );
  });
});

describe("calendar page: attendance history", () => {
  const OCCURRENCE_DATE = "2026-10-15";
  const OCCURRENCE_ID = "00000000-0000-4000-8000-000000000501";
  const HISTORY_PATH = /\/attendance\/[^/?]+\/history$/;

  function makeHistoryEntry(
    occurrenceId: string,
    overrides: Partial<AttendanceRecordHistory> = {},
  ): AttendanceRecordHistory {
    return {
      id: overrides.id ?? crypto.randomUUID(),
      attendanceRecordId: "00000000-0000-4000-8000-000000000601",
      semesterId: SEMESTER_ONE.id,
      userId: "user_test",
      actorUserId: "user_test",
      previousStatus: null,
      previousNote: null,
      newStatus: "present",
      newNote: null,
      changedAt: "2026-11-24T09:20:00.000Z",
      ...overrides,
    };
  }

  function historyRequestCount(api: {
    readonly calls: readonly RecordedCall[];
  }): number {
    return api.calls.filter(
      (call) => call.method === "GET" && HISTORY_PATH.test(call.url),
    ).length;
  }

  function clickDay(day: number): void {
    const cell = Array.from(
      screen.getByRole("grid").querySelectorAll("[role='gridcell']"),
    ).find(
      (candidate) =>
        candidate.querySelector("span")?.textContent === String(day),
    );

    if (cell === undefined) {
      throw new Error(`No grid cell for day ${day}.`);
    }

    fireEvent.click(cell);
  }

  function regionOf(disclosure: HTMLElement): HTMLElement {
    const id = disclosure.getAttribute("aria-controls");
    const region = id === null ? null : document.getElementById(id);

    if (region === null) {
      throw new Error("The history region is missing.");
    }

    return region;
  }

  async function openDayPanel(): Promise<void> {
    await screen.findByText("Calendar");
    await showMonthOf(OCCURRENCE_DATE);
    const badge = await screen.findByText("1 dated class");
    const cell = badge.closest("[role='gridcell']") as HTMLElement;
    fireEvent.click(cell);
    await screen.findByText(OCCURRENCE_DATE);
    await waitFor(() => {
      expect(screen.queryByText("Loading attendance…")).toBeNull();
    });
  }

  function renderDay(
    options: {
      readonly historyEntries?: readonly AttendanceRecordHistory[];
      readonly marked?: boolean;
      readonly failUpdateAttendance?: Response;
      readonly status?: AttendanceStatus;
      readonly note?: string | null;
    } = {},
  ) {
    const occurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    const marked = options.marked ?? true;
    const api = installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [occurrence],
      attendance: marked
        ? [
            makeAttendanceRecord(occurrence.id, {
              status: options.status ?? "present",
              note: options.note ?? null,
            }),
          ]
        : [],
      ...(options.historyEntries === undefined
        ? {}
        : { history: { [occurrence.id]: options.historyEntries } }),
      ...(options.failUpdateAttendance === undefined
        ? {}
        : { failUpdateAttendance: options.failUpdateAttendance }),
    });
    const rendered = renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    return { occurrence, api, rendered };
  }

  async function openDisclosure(): Promise<HTMLElement> {
    const disclosure = await screen.findByRole("button", {
      name: /Attendance history/,
    });
    fireEvent.click(disclosure);
    return disclosure;
  }

  async function saveStatusChange(status: "present" | "absent" | "excused") {
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialogHeading = await screen.findByText("Mark attendance");
    const dialog = within(dialogHeading.parentElement as HTMLElement);
    fireEvent.click(dialog.getByRole("button", { name: status }));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  }

  it("shows a disclosure for a marked occurrence", async () => {
    renderDay();
    await openDayPanel();

    const disclosure = await screen.findByRole("button", {
      name: /Attendance history/,
    });
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    expect(disclosure.getAttribute("aria-controls")).toBe(
      `attendance-history-${OCCURRENCE_ID}`,
    );
    expect(disclosure.getAttribute("aria-label")).toBe(
      "Attendance history for Physics",
    );
  });

  it("does not show a disclosure for an unmarked occurrence", async () => {
    renderDay({ marked: false });
    await openDayPanel();

    expect(await screen.findByText("Unmarked")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Attendance history/ }),
    ).toBeNull();
  });

  it("fetches history on the first expansion only", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
    });
    await openDayPanel();
    expect(historyRequestCount(api)).toBe(0);

    const disclosure = await openDisclosure();

    expect(await screen.findByText("Marked Present")).toBeTruthy();
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(historyRequestCount(api)).toBe(1);
  });

  it("reuses cached history when the disclosure is reopened", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
    });
    await openDayPanel();

    const disclosure = await openDisclosure();
    await screen.findByText("Marked Present");

    fireEvent.click(disclosure);
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(disclosure);
    expect(
      await within(regionOf(disclosure)).findByText("Marked Present"),
    ).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);
  });

  it("renders multiple entries oldest first", async () => {
    const { api } = renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID),
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "excused",
          changedAt: "2026-11-25T11:30:00.000Z",
        }),
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "excused",
          newStatus: "absent",
          changedAt: "2026-11-26T16:15:00.000Z",
        }),
      ],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();
    await within(regionOf(disclosure)).findByText("Marked Present");

    const entries = within(regionOf(disclosure)).getAllByRole("listitem");
    expect(entries).toHaveLength(3);
    expect(entries[0]?.textContent).toContain("Marked Present");
    expect(entries[1]?.textContent).toContain("Changed Present to Excused");
    expect(entries[2]?.textContent).toContain("Changed Excused to Absent");
    expect(historyRequestCount(api)).toBe(1);
  });

  it("renders the initial mark", async () => {
    renderDay({ historyEntries: [makeHistoryEntry(OCCURRENCE_ID)] });
    await openDayPanel();
    const disclosure = await openDisclosure();

    expect(
      await within(regionOf(disclosure)).findByText("Marked Present"),
    ).toBeTruthy();
  });

  it("renders a status correction", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "excused",
          changedAt: "2026-11-25T11:30:00.000Z",
        }),
      ],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();

    expect(
      await within(regionOf(disclosure)).findByText(
        "Changed Present to Excused",
      ),
    ).toBeTruthy();
  });

  it("renders a note that was added", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          newNote: "Doctor's appointment",
        }),
      ],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();

    expect(
      await within(regionOf(disclosure)).findByText(
        "Note added: Doctor's appointment",
      ),
    ).toBeTruthy();
  });

  it("renders a changed note with both notes available", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "excused",
          previousNote: "Doctor's appointment",
          newNote: "Rescheduled",
        }),
      ],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();

    const note = await within(regionOf(disclosure)).findByText(/^Note changed/);
    expect(note.textContent).toContain("Doctor's appointment");
    expect(note.textContent).toContain("Rescheduled");
  });

  it("renders a cleared note", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "excused",
          previousNote: "Doctor's appointment",
          newNote: null,
        }),
      ],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();

    const note = await within(regionOf(disclosure)).findByText(/^Note cleared/);
    expect(note.textContent).toContain("Doctor's appointment");
  });

  it("omits the note line when the note did not change", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "excused",
          previousNote: "kept",
          newNote: "kept",
        }),
      ],
      note: "kept",
    });
    await openDayPanel();
    const disclosure = await openDisclosure();
    const region = regionOf(disclosure);

    expect(
      await within(region).findByText("Changed Present to Excused"),
    ).toBeTruthy();
    expect(within(region).queryByText(/^Note /)).toBeNull();
  });

  it("renders a note-only addition without a status sentence", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "present",
          newNote: "Doctor's appointment",
        }),
      ],
    });
    await openDayPanel();
    const region = regionOf(await openDisclosure());

    expect(
      await within(region).findByText("Note added: Doctor's appointment"),
    ).toBeTruthy();
    expect(within(region).queryByText(/^Changed /)).toBeNull();
  });

  it("renders a note-only change without a status sentence", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "present",
          previousNote: "Doctor's appointment",
          newNote: "Rescheduled",
        }),
      ],
    });
    await openDayPanel();
    const region = regionOf(await openDisclosure());

    const note = await within(region).findByText(/^Note changed/);
    expect(note.textContent).toContain("Doctor's appointment");
    expect(note.textContent).toContain("Rescheduled");
    expect(within(region).queryByText(/^Changed /)).toBeNull();
  });

  it("renders a note-only clearing without a status sentence", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "present",
          previousNote: "Doctor's appointment",
          newNote: null,
        }),
      ],
    });
    await openDayPanel();
    const region = regionOf(await openDisclosure());

    const note = await within(region).findByText(/^Note cleared/);
    expect(note.textContent).toContain("Doctor's appointment");
    expect(within(region).queryByText(/^Changed /)).toBeNull();
  });

  it("does not describe an entry with no visible change", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "present",
          previousNote: "kept",
          newNote: "kept",
        }),
      ],
      note: "kept",
    });
    await openDayPanel();
    const region = regionOf(await openDisclosure());

    expect(await within(region).findByText("No change recorded")).toBeTruthy();
    expect(within(region).queryByText(/^Changed /)).toBeNull();
    expect(within(region).queryByText(/^Note /)).toBeNull();
  });

  it("treats a whitespace-only note as absent", async () => {
    renderDay({
      historyEntries: [
        makeHistoryEntry(OCCURRENCE_ID, {
          previousStatus: "present",
          newStatus: "present",
          newNote: "   ",
        }),
      ],
    });
    await openDayPanel();
    const region = regionOf(await openDisclosure());

    expect(await within(region).findByText("No change recorded")).toBeTruthy();
    expect(within(region).queryByText(/Note added/)).toBeNull();
  });

  it("formats each timestamp with its exact instant", async () => {
    const changedAt = "2026-11-24T09:20:00.000Z";
    renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID, { changedAt })],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();
    const region = regionOf(disclosure);
    await within(region).findByText("Marked Present");

    const instant = new Date(changedAt);
    const expectedDate = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(instant);
    const expectedTime = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(instant);

    const time = region.querySelector("time");
    expect(time).not.toBeNull();
    expect(time?.getAttribute("dateTime")).toBe(changedAt);
    expect(time?.textContent).toBe(`${expectedDate} · ${expectedTime}`);
    expect(time?.textContent).toMatch(/\d{1,2}:\d{2}/);
  });

  it("shows a loading state while history loads", async () => {
    let resolveHistory: ((value: Response) => void) | undefined;
    let historyAttempts = 0;
    const entry = makeHistoryEntry(OCCURRENCE_ID);
    renderDay();
    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (HISTORY_PATH.test(String(input))) {
          historyAttempts += 1;

          return new Promise<Response>((resolve) => {
            resolveHistory = resolve;
          });
        }

        return baseFetch(input, init);
      }),
    );

    await openDayPanel();
    const disclosure = await openDisclosure();
    const region = regionOf(disclosure);
    const status = within(disclosure.parentElement as HTMLElement).getByRole(
      "status",
    );

    await waitFor(() =>
      expect(status.textContent).toBe("Loading attendance history…"),
    );
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(historyAttempts).toBe(1);

    resolveHistory?.(jsonResponse({ history: [entry] }));

    expect(await within(region).findByText("Marked Present")).toBeTruthy();
    expect(region.getAttribute("aria-busy")).toBe("false");
    expect(status.textContent).toBe("");
  });

  it("shows an empty history state", async () => {
    renderDay({ historyEntries: [] });
    await openDayPanel();
    const disclosure = await openDisclosure();

    expect(
      await within(regionOf(disclosure)).findByText(
        "No attendance history recorded yet.",
      ),
    ).toBeTruthy();
    expect(disclosure.textContent).toContain("Attendance history (0)");
  });

  it("shows an error state and retries", async () => {
    let historyAttempts = 0;
    const entry = makeHistoryEntry(OCCURRENCE_ID);
    renderDay();
    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (HISTORY_PATH.test(String(input))) {
          historyAttempts += 1;

          if (historyAttempts === 1) {
            return errorResponse(
              "unavailable",
              "Attendance history is unavailable.",
              undefined,
              503,
            );
          }

          return jsonResponse({ history: [entry] });
        }

        return baseFetch(input, init);
      }),
    );

    await openDayPanel();
    const disclosure = await openDisclosure();
    const region = regionOf(disclosure);

    const alert = await within(region).findByRole("alert");
    expect(alert.textContent).toContain("Attendance history is unavailable.");
    expect(historyAttempts).toBe(1);

    fireEvent.click(within(region).getByRole("button", { name: "Retry" }));

    expect(await within(region).findByText("Marked Present")).toBeTruthy();
    expect(historyAttempts).toBe(2);
  });

  it("refreshes an expanded timeline after a successful correction", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();
    await screen.findByText("Marked Present");
    expect(historyRequestCount(api)).toBe(1);

    await saveStatusChange("absent");

    expect(await screen.findByText("Changed Present to Absent")).toBeTruthy();
    expect(historyRequestCount(api)).toBe(2);
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
  });

  it("refreshes a collapsed timeline on its next expansion", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
    });
    await openDayPanel();
    const disclosure = await openDisclosure();
    await screen.findByText("Marked Present");
    fireEvent.click(disclosure);
    expect(historyRequestCount(api)).toBe(1);

    await saveStatusChange("absent");
    await waitFor(() =>
      expect(screen.queryByText("Mark attendance")).toBeNull(),
    );
    expect(historyRequestCount(api)).toBe(1);

    const reopened = screen.getByRole("button", {
      name: /Attendance history/,
    });
    fireEvent.click(reopened);

    expect(await screen.findByText("Changed Present to Absent")).toBeTruthy();
    expect(historyRequestCount(api)).toBe(2);
  });

  it("refetches an expanded timeline when a correction lands mid-load", async () => {
    const historyResolvers: Array<(value: Response) => void> = [];
    const signals: Array<AbortSignal | undefined> = [];
    renderDay();
    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (HISTORY_PATH.test(String(input))) {
          signals.push(init?.signal ?? undefined);

          return new Promise<Response>((resolve) => {
            historyResolvers.push(resolve);
          });
        }

        return baseFetch(input, init);
      }),
    );

    await openDayPanel();
    const disclosure = await openDisclosure();
    expect(signals).toHaveLength(1);
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");

    // A genuine correction while the first history load is still pending.
    await saveStatusChange("absent");

    await waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");

    // The superseded response must not render or replace the pending one.
    await act(async () => {
      historyResolvers[0]?.(
        jsonResponse({
          history: [makeHistoryEntry(OCCURRENCE_ID, { newStatus: "excused" })],
        }),
      );
    });

    expect(screen.queryByText("Marked Excused")).toBeNull();
    expect(screen.getByText("Loading attendance history…")).toBeTruthy();

    await act(async () => {
      historyResolvers[1]?.(
        jsonResponse({
          history: [
            makeHistoryEntry(OCCURRENCE_ID),
            makeHistoryEntry(OCCURRENCE_ID, {
              previousStatus: "present",
              newStatus: "absent",
              changedAt: "2026-11-26T16:15:00.000Z",
            }),
          ],
        }),
      );
    });

    expect(await screen.findByText("Changed Present to Absent")).toBeTruthy();
    expect(screen.queryByText("Marked Excused")).toBeNull();
  });

  it("keeps cached history when a correction fails", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
      failUpdateAttendance: errorResponse(
        "validation_failed",
        "That correction was rejected.",
        undefined,
        422,
      ),
    });
    await openDayPanel();
    const disclosure = await openDisclosure();
    await screen.findByText("Marked Present");

    await saveStatusChange("absent");
    expect(
      await screen.findByText("That correction was rejected."),
    ).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(disclosure);
    fireEvent.click(disclosure);

    expect(
      await within(regionOf(disclosure)).findByText("Marked Present"),
    ).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);
  });

  it("keeps each occurrence's timeline independent", async () => {
    const secondOccurrenceId = "00000000-0000-4000-8000-000000000511";
    const firstOccurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    const secondOccurrence = makeClassOccurrence({
      date: OCCURRENCE_DATE,
      id: secondOccurrenceId,
      startTime: "11:00",
      endTime: "12:00",
    });
    const api = installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [PHYSICS],
      occurrences: [firstOccurrence, secondOccurrence],
      attendance: [
        makeAttendanceRecord(firstOccurrence.id, { status: "present" }),
        makeAttendanceRecord(secondOccurrence.id, {
          id: "00000000-0000-4000-8000-000000000602",
          status: "absent",
        }),
      ],
      history: {
        [firstOccurrence.id]: [
          makeHistoryEntry(firstOccurrence.id, { newStatus: "present" }),
        ],
        [secondOccurrence.id]: [
          makeHistoryEntry(secondOccurrence.id, { newStatus: "present" }),
          makeHistoryEntry(secondOccurrence.id, {
            previousStatus: "present",
            newStatus: "absent",
            changedAt: "2026-11-25T11:30:00.000Z",
          }),
        ],
      },
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");
    await showMonthOf(OCCURRENCE_DATE);
    const badge = await screen.findByText("2 dated classes");
    const cell = badge.closest("[role='gridcell']") as HTMLElement;
    fireEvent.click(cell);
    await waitFor(() => {
      expect(screen.queryByText("Loading attendance…")).toBeNull();
    });

    const disclosures = screen.getAllByRole("button", {
      name: /Attendance history/,
    });
    expect(disclosures).toHaveLength(2);
    const first = disclosures[0]!;
    const second = disclosures[1]!;

    fireEvent.click(first);
    expect(
      await within(regionOf(first)).findByText("Marked Present"),
    ).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);
    expect(within(regionOf(second)).queryAllByRole("listitem")).toHaveLength(0);

    fireEvent.click(second);
    expect(
      await within(regionOf(second)).findByText("Changed Present to Absent"),
    ).toBeTruthy();
    expect(historyRequestCount(api)).toBe(2);
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(second.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(second);
    expect(second.getAttribute("aria-expanded")).toBe("false");
    expect(within(regionOf(first)).getByText("Marked Present")).toBeTruthy();

    fireEvent.click(first);
    fireEvent.click(first);
    expect(
      await within(regionOf(first)).findByText("Marked Present"),
    ).toBeTruthy();
    expect(historyRequestCount(api)).toBe(2);
  });

  it("keeps cached history when the day panel is closed and reopened", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
    });
    await openDayPanel();
    await openDisclosure();
    await screen.findByText("Marked Present");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Marked Present")).toBeNull();

    const badge = await screen.findByText("1 dated class");
    fireEvent.click(badge.closest("[role='gridcell']") as HTMLElement);

    const reopened = await screen.findByRole("button", {
      name: /Attendance history/,
    });
    expect(reopened.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText("Marked Present")).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);
  });

  it("keeps cached history when another date is shown and the first returns", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
    });
    await openDayPanel();
    await openDisclosure();
    await screen.findByText("Marked Present");

    clickDay(16);
    expect(
      await screen.findByText("No dated classes on this day."),
    ).toBeTruthy();

    clickDay(15);
    expect(await screen.findByText("Marked Present")).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);
  });

  it("keeps cached history after a no-op save", async () => {
    const { api } = renderDay({
      historyEntries: [makeHistoryEntry(OCCURRENCE_ID)],
      note: "kept",
    });
    await openDayPanel();
    await openDisclosure();
    await screen.findByText("Marked Present");
    expect(historyRequestCount(api)).toBe(1);

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = within(
      (await screen.findByText("Mark attendance")).parentElement as HTMLElement,
    );
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.queryByText("Mark attendance")).toBeNull(),
    );
    expect(historyRequestCount(api)).toBe(1);
    expect(screen.getByText("Marked Present")).toBeTruthy();
  });

  it("ignores a stale response after collapsing and expanding again", async () => {
    const historyResolvers: Array<(value: Response) => void> = [];
    const signals: Array<AbortSignal | undefined> = [];
    renderDay();
    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (HISTORY_PATH.test(String(input))) {
          signals.push(init?.signal ?? undefined);

          return new Promise<Response>((resolve) => {
            historyResolvers.push(resolve);
          });
        }

        return baseFetch(input, init);
      }),
    );
    await openDayPanel();
    const disclosure = await openDisclosure();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    fireEvent.click(disclosure);
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    expect(signals[0]?.aborted).toBe(true);

    fireEvent.click(disclosure);
    expect(signals).toHaveLength(2);

    historyResolvers[1]?.(
      jsonResponse({
        history: [
          makeHistoryEntry(OCCURRENCE_ID),
          makeHistoryEntry(OCCURRENCE_ID, {
            previousStatus: "present",
            newStatus: "absent",
            changedAt: "2026-11-26T16:15:00.000Z",
          }),
        ],
      }),
    );
    expect(await screen.findByText("Changed Present to Absent")).toBeTruthy();

    historyResolvers[0]?.(
      jsonResponse({
        history: [makeHistoryEntry(OCCURRENCE_ID, { newStatus: "excused" })],
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Changed Present to Absent")).toBeTruthy();
      expect(screen.queryByText("Marked Excused")).toBeNull();
    });
  });

  it("aborts an in-flight history request when the page unmounts", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const { rendered } = renderDay();
    const baseFetch = globalThis.fetch as (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (HISTORY_PATH.test(String(input))) {
          signals.push(init?.signal ?? undefined);
          return new Promise<Response>(() => {});
        }

        return baseFetch(input, init);
      }),
    );

    await openDayPanel();
    await openDisclosure();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    rendered.unmount();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("does not reuse history across semesters", async () => {
    const secondOccurrenceId = "00000000-0000-4000-8000-000000000521";
    const physicsTwo = makeSubject(SEMESTER_TWO.id, "Physics II", {
      id: "00000000-0000-4000-8000-000000000111",
    });
    const firstOccurrence = makeClassOccurrence({ date: OCCURRENCE_DATE });
    const secondOccurrence = makeClassOccurrence({
      date: OCCURRENCE_DATE,
      id: secondOccurrenceId,
      semesterId: SEMESTER_TWO.id,
      subjectId: physicsTwo.id,
    });
    const api = installFakeApi({
      semesters: [SEMESTER_ONE, SEMESTER_TWO],
      exceptions: [],
      subjects: [PHYSICS, physicsTwo],
      occurrences: [firstOccurrence, secondOccurrence],
      attendance: [
        makeAttendanceRecord(firstOccurrence.id, { status: "present" }),
        makeAttendanceRecord(secondOccurrence.id, {
          id: "00000000-0000-4000-8000-000000000603",
          semesterId: SEMESTER_TWO.id,
          status: "absent",
        }),
      ],
      history: {
        [firstOccurrence.id]: [
          makeHistoryEntry(firstOccurrence.id, { newStatus: "present" }),
        ],
        [secondOccurrence.id]: [
          makeHistoryEntry(secondOccurrence.id, {
            semesterId: SEMESTER_TWO.id,
            newStatus: "excused",
          }),
        ],
      },
    });
    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await openDayPanel();
    await openDisclosure();
    expect(await screen.findByText("Marked Present")).toBeTruthy();
    expect(historyRequestCount(api)).toBe(1);

    fireEvent.change(screen.getByLabelText("Semester"), {
      target: { value: SEMESTER_TWO.id },
    });

    await waitFor(() => expect(screen.getByText("Physics II")).toBeTruthy());
    const secondDisclosure = await screen.findByRole("button", {
      name: /Attendance history/,
    });
    expect(secondDisclosure.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(secondDisclosure);

    expect(await screen.findByText("Marked Excused")).toBeTruthy();
    expect(screen.queryByText("Marked Present")).toBeNull();
    expect(historyRequestCount(api)).toBe(2);
  });
});

describe("calendar page: navigation and date handling", () => {
  it("navigates months and shows today", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    await screen.findByText("Calendar");

    const now = new Date();
    const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const heading = () => monthHeadingText();

    expect(heading()).toBe(monthLabel(thisMonth));

    // Next month
    fireEvent.click(screen.getByRole("button", { name: "Next →" }));
    expect(heading()).toBe(
      monthLabel(
        new Date(thisMonth.getFullYear(), thisMonth.getMonth() + 1, 1),
      ),
    );

    // Previous month, twice, from the following month
    fireEvent.click(screen.getByRole("button", { name: "← Prev" }));
    fireEvent.click(screen.getByRole("button", { name: "← Prev" }));
    expect(heading()).toBe(
      monthLabel(
        new Date(thisMonth.getFullYear(), thisMonth.getMonth() - 1, 1),
      ),
    );

    // Today returns to the month the page opened on
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(heading()).toBe(monthLabel(thisMonth));
  });

  it("switches semesters correctly", async () => {
    installFakeApi({
      semesters: [SEMESTER_ONE, SEMESTER_TWO],
      exceptions: [
        makeDayException(SEMESTER_ONE.id, {
          id: "00000000-0000-4000-8000-000000000309",
          date: "2026-10-15",
          kind: "holiday",
        }),
        makeDayException(SEMESTER_TWO.id, {
          id: "00000000-0000-4000-8000-000000000310",
          date: "2026-02-15",
          kind: "holiday",
        }),
      ],
      subjects: [],
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);
    await screen.findByText("Calendar");
    await showMonthOf("2026-10-15");

    expect(await screen.findByText("Holiday")).toBeTruthy();
    expect(screen.getByText(/2026-09-01 → 2026-12-20/)).toBeTruthy();

    // Switch semester
    fireEvent.change(screen.getByLabelText("Semester"), {
      target: { value: SEMESTER_TWO.id },
    });

    // The date range shown is the selected semester's, not the previous one's.
    await screen.findByText(/2026-01-15 → 2026-05-15/);
    expect(screen.queryByText(/2026-09-01 → 2026-12-20/)).toBeNull();

    // The other semester's own holidays are what the calendar renders.
    await showMonthOf("2026-02-15");
    expect(await screen.findByText("Holiday")).toBeTruthy();
  });

  it("shows loading and error states", async () => {
    const failExceptions = errorResponse(
      "unavailable",
      "Exceptions are unavailable",
      undefined,
      503,
    );

    installFakeApi({
      semesters: [SEMESTER_ONE],
      exceptions: [],
      subjects: [],
      failExceptions,
    });

    renderCalendar(`/calendar?semester=${SEMESTER_ONE.id}`);

    // A failed exceptions load must not be presented as an empty calendar: the
    // page shows a status panel with the server's message and a Retry control.
    const retry = await screen.findByRole("button", { name: "Retry" });
    const statusPanel = retry.closest("[role='status']");

    expect(statusPanel).not.toBeNull();
    expect(statusPanel?.textContent).toContain("unavailable");
    expect(screen.queryByRole("grid")).toBeNull();
  });
});
