import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceRecordHistory } from "@gpa/shared";
import { getAttendanceHistory } from "./attendance";
import { ApiRequestError } from "./client";

/**
 * Browser-side tests for the attendance-history client.
 *
 * `fetch` is stubbed, so these cover the request path, abort forwarding and
 * the response contract. The Express route and its SQL are covered by the
 * API suite; the calendar's rendering is covered by CalendarPage tests.
 */

const SEMESTER_ID = "00000000-0000-4000-8000-000000000001";
const OCCURRENCE_ID = "00000000-0000-4000-8000-000000000501";
const HISTORY_URL = `/semesters/${SEMESTER_ID}/attendance/${OCCURRENCE_ID}/history`;

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function makeEntry(
  overrides: Partial<AttendanceRecordHistory> = {},
): AttendanceRecordHistory {
  return {
    id: "00000000-0000-4000-8000-000000000701",
    attendanceRecordId: "00000000-0000-4000-8000-000000000601",
    semesterId: SEMESTER_ID,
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getAttendanceHistory", () => {
  it("requests the occurrence history and returns the parsed entries", async () => {
    const entry = makeEntry();
    const fetchMock = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
      ): Promise<Response> => jsonResponse({ history: [entry] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const history = await getAttendanceHistory(SEMESTER_ID, OCCURRENCE_ID);

    expect(history).toEqual([entry]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [firstCall] = fetchMock.mock.calls;
    expect(String(firstCall?.[0])).toBe(HISTORY_URL);
    expect(firstCall?.[1]?.method).toBeUndefined();
  });

  it("forwards the caller's abort signal", async () => {
    const fetchMock = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
      ): Promise<Response> => jsonResponse({ history: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await getAttendanceHistory(SEMESTER_ID, OCCURRENCE_ID, controller.signal);

    const [firstCall] = fetchMock.mock.calls;
    expect(firstCall?.[1]?.signal).toBe(controller.signal);
  });

  it.each([
    {
      status: 401,
      code: "sign_in_required",
      message: "Sign in to view attendance history.",
    },
    {
      status: 404,
      code: "class_occurrence_not_found",
      message: "That class occurrence does not exist.",
    },
    {
      status: 503,
      code: "unavailable",
      message: "Attendance is unavailable.",
    },
  ])(
    "propagates a $status response as an ApiRequestError",
    async ({ status, code, message }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => jsonResponse({ error: { code, message } }, status)),
      );

      const error: unknown = await getAttendanceHistory(
        SEMESTER_ID,
        OCCURRENCE_ID,
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiRequestError);
      expect((error as ApiRequestError).status).toBe(status);
      expect((error as ApiRequestError).code).toBe(code);
      expect((error as ApiRequestError).message).toBe(message);
      expect((error as ApiRequestError).issues).toEqual([]);
    },
  );

  it("rejects a response whose history does not match the schema", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ history: [{ id: "not-a-uuid" }] })),
    );

    const error: unknown = await getAttendanceHistory(
      SEMESTER_ID,
      OCCURRENCE_ID,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiRequestError);
  });
});
