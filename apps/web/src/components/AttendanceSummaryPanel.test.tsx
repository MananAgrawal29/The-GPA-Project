import type { ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AttendanceSummary,
  AttendanceSummaryTotals,
  AttendanceTargetSummary,
  Semester,
} from "@gpa/shared";
import AttendanceSummaryPanel from "./AttendanceSummaryPanel";

const SEMESTER: Semester = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Semester 1",
  academicYear: "2026-27",
  startDate: "2026-07-01",
  endDate: "2026-12-15",
  status: "active",
  createdAt: "2026-07-01T00:00:00.000Z",
  updatedAt: "2026-07-01T00:00:00.000Z",
};

const AS_OF = "2026-11-26";

function makeTotals(
  overrides: Partial<AttendanceSummaryTotals> = {},
): AttendanceSummaryTotals {
  const markedCount = overrides.markedCount ?? 0;

  return {
    totalOccurrenceCount: 0,
    heldCount: 0,
    upcomingCount: 0,
    cancelledCount: 0,
    markedCount,
    presentCount: 0,
    absentCount: 0,
    excusedCount: 0,
    unmarkedCount: 0,
    remainingPotentialCount: 0,
    markedCancelledCount: 0,
    attendancePercentage: markedCount === 0 ? null : 0,
    excusedInclusivePercentage: markedCount === 0 ? null : 0,
    ...overrides,
  };
}

function makeTarget(
  overrides: Partial<AttendanceTargetSummary> = {},
): AttendanceTargetSummary {
  return {
    percent: 75,
    state: "reachable",
    currentlyAtOrAboveTarget: false,
    maxPossiblePercentage: 100,
    neededToReach: 0,
    canMiss: 0,
    ...overrides,
  };
}

function makeSummary(
  overrides: Partial<AttendanceSummary> = {},
): AttendanceSummary {
  return {
    semesterId: SEMESTER.id,
    fromDate: "2026-07-01",
    toDate: "2026-12-15",
    asOfDate: AS_OF,
    generatedOnly: true,
    totals: makeTotals(),
    target: null,
    subjects: [],
    ...overrides,
  };
}

function installFetch(summary: AttendanceSummary) {
  const urls: string[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);

      return {
        ok: true,
        status: 200,
        json: async () => ({ summary }),
      } as unknown as Response;
    }),
  );

  return urls;
}

function renderPanel(
  props: Partial<ComponentProps<typeof AttendanceSummaryPanel>> = {},
) {
  const onGenerate = vi.fn();

  render(
    <AttendanceSummaryPanel
      semester={SEMESTER}
      asOf={AS_OF}
      monthRange={{ fromDate: "2026-10-26", toDate: "2026-11-29" }}
      reloadToken={0}
      generationPending={false}
      onGenerate={onGenerate}
      {...props}
    />,
  );

  return { onGenerate };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("attendance summary panel", () => {
  it("shows the strict headline, excused-inclusive metric, and subject rows", async () => {
    installFetch(
      makeSummary({
        totals: makeTotals({
          totalOccurrenceCount: 25,
          heldCount: 20,
          upcomingCount: 2,
          cancelledCount: 3,
          markedCount: 18,
          presentCount: 14,
          absentCount: 3,
          excusedCount: 1,
          unmarkedCount: 2,
          remainingPotentialCount: 4,
          attendancePercentage: 77.78,
          excusedInclusivePercentage: 83.33,
        }),
        target: makeTarget({
          percent: 75,
          state: "reachable",
          currentlyAtOrAboveTarget: true,
          maxPossiblePercentage: 81.82,
          neededToReach: 3,
          canMiss: 1,
        }),
        subjects: [
          {
            subjectId: "00000000-0000-4000-8000-000000000101",
            subjectName: "Physics",
            totals: makeTotals({
              totalOccurrenceCount: 20,
              heldCount: 16,
              upcomingCount: 2,
              cancelledCount: 2,
              markedCount: 15,
              presentCount: 12,
              absentCount: 2,
              excusedCount: 1,
              unmarkedCount: 1,
              remainingPotentialCount: 3,
              attendancePercentage: 80,
              excusedInclusivePercentage: 86.67,
            }),
            target: null,
          },
        ],
      }),
    );

    renderPanel();

    expect(await screen.findByText("77.8%")).toBeTruthy();
    expect(
      screen.getByText(/Present 14 of 18 marked · excused-inclusive 83.3%/),
    ).toBeTruthy();
    expect(screen.getByText("Physics")).toBeTruthy();
    expect(screen.getByText("80.0%")).toBeTruthy();
    expect(screen.getByText("Marked")).toBeTruthy();
    expect(screen.getByText("Unmarked classes")).toBeTruthy();
  });

  it("never renders a null percentage as 0%", async () => {
    installFetch(
      makeSummary({
        totals: makeTotals({ unmarkedCount: 5, remainingPotentialCount: 5 }),
        target: makeTarget({
          state: "no_data",
          currentlyAtOrAboveTarget: false,
          maxPossiblePercentage: null,
          neededToReach: null,
          canMiss: null,
        }),
      }),
    );

    renderPanel();

    expect(
      await screen.findByText("No attendance data for this range yet."),
    ).toBeTruthy();
    expect(screen.queryByText("0.0%")).toBeNull();
    expect(screen.queryByText("0%")).toBeNull();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("says a target is currently above without being secured", async () => {
    installFetch(
      makeSummary({
        totals: makeTotals({
          markedCount: 20,
          presentCount: 20,
          upcomingCount: 10,
          remainingPotentialCount: 10,
          attendancePercentage: 100,
          excusedInclusivePercentage: 100,
        }),
        target: makeTarget({
          currentlyAtOrAboveTarget: true,
          maxPossiblePercentage: 100,
          neededToReach: 3,
          canMiss: 7,
        }),
      }),
    );

    renderPanel();

    expect(
      await screen.findByText(
        /Currently above target, not yet secured\. If all 10 remaining classes are recorded, keep at least 3 present/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Target secured/)).toBeNull();
  });

  it("asks for a minimum number of present marks when below target", async () => {
    installFetch(
      makeSummary({
        totals: makeTotals({
          markedCount: 4,
          presentCount: 2,
          absentCount: 2,
          unmarkedCount: 6,
          remainingPotentialCount: 6,
          attendancePercentage: 50,
          excusedInclusivePercentage: 50,
        }),
        target: makeTarget({
          maxPossiblePercentage: 80,
          neededToReach: 4,
          canMiss: 2,
        }),
      }),
    );

    renderPanel();

    expect(
      await screen.findByText(
        /Needs at least 4 of the 6 remaining classes present to reach 75%/,
      ),
    ).toBeTruthy();
  });

  it("reports a secured target and how many classes can be missed", async () => {
    installFetch(
      makeSummary({
        totals: makeTotals({
          markedCount: 40,
          presentCount: 36,
          absentCount: 4,
          upcomingCount: 4,
          remainingPotentialCount: 4,
          attendancePercentage: 90,
          excusedInclusivePercentage: 90,
        }),
        target: makeTarget({
          state: "achieved",
          currentlyAtOrAboveTarget: true,
          maxPossiblePercentage: 81.82,
          neededToReach: 0,
          canMiss: 4,
        }),
      }),
    );

    renderPanel();

    expect(await screen.findByText(/Target secured/)).toBeTruthy();
    expect(
      screen.getByText(/you can miss all 4 remaining classes/),
    ).toBeTruthy();
  });

  it("reports an unreachable target with the best possible percentage", async () => {
    installFetch(
      makeSummary({
        totals: makeTotals({
          markedCount: 40,
          presentCount: 10,
          absentCount: 30,
          upcomingCount: 5,
          remainingPotentialCount: 5,
          attendancePercentage: 25,
          excusedInclusivePercentage: 25,
        }),
        target: makeTarget({
          state: "unreachable",
          maxPossiblePercentage: 33.33,
          neededToReach: null,
          canMiss: null,
        }),
      }),
    );

    renderPanel();

    expect(
      await screen.findByText(
        /75% can no longer be reached this semester — even if all 5 remaining classes are present, the best possible is 33.3%/,
      ),
    ).toBeTruthy();
  });

  it("never calls an empty range unreachable", async () => {
    installFetch(
      makeSummary({
        target: makeTarget({
          state: "no_data",
          maxPossiblePercentage: null,
          neededToReach: null,
          canMiss: null,
        }),
      }),
    );

    renderPanel();

    await screen.findByText("No attendance data for this range yet.");
    expect(screen.queryByText(/unreachable/i)).toBeNull();
    expect(
      screen.getByText("No dated classes found — generate classes first."),
    ).toBeTruthy();
  });

  it("sends the local asOf and the whole-semester default", async () => {
    const urls = installFetch(makeSummary());

    renderPanel();

    await screen.findByText(/As of 2026-11-26/);
    await waitFor(() => expect(urls).toHaveLength(1));

    const url = urls[0] ?? "";
    expect(url).toContain("/attendance/summary?");
    expect(url).toContain(`asOf=${AS_OF}`);
    expect(url).not.toContain("from=");
    expect(url).toContain("target=75");
  });

  it("switches to the visible month and sends both range bounds", async () => {
    const urls = installFetch(makeSummary());

    renderPanel();
    await screen.findByText(/As of 2026-11-26/);

    fireEvent.click(screen.getByRole("button", { name: "This month" }));

    await waitFor(() =>
      expect(urls.some((url) => url.includes("from=2026-10-26"))).toBe(true),
    );

    const monthUrl = urls.find((url) => url.includes("from=2026-10-26")) ?? "";
    expect(monthUrl).toContain("to=2026-11-29");
  });

  it("sends a valid target and ignores an invalid one", async () => {
    const urls = installFetch(makeSummary());

    renderPanel();
    await screen.findByText(/As of 2026-11-26/);

    const input = screen.getByLabelText("Target %");
    fireEvent.change(input, { target: { value: "80" } });

    await waitFor(() =>
      expect(urls.some((url) => url.includes("target=80"))).toBe(true),
    );

    const beforeInvalid = urls.length;
    fireEvent.change(input, { target: { value: "0" } });
    expect(
      await screen.findByText(
        "Enter a whole number from 1 to 100 to project a target.",
      ),
    ).toBeTruthy();

    await waitFor(() => expect(urls.length).toBeGreaterThan(beforeInvalid));
    expect(urls[urls.length - 1]).not.toContain("target=");
  });

  it("generates for the visible month when the month scope is active", async () => {
    installFetch(makeSummary());

    const { onGenerate } = renderPanel();
    await screen.findByText(/As of 2026-11-26/);

    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Generate classes for this range",
      }),
    );

    expect(onGenerate).toHaveBeenCalledWith({
      fromDate: "2026-10-26",
      toDate: "2026-11-29",
    });
  });

  it("generates for the whole semester by default", async () => {
    installFetch(makeSummary());

    const { onGenerate } = renderPanel();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Generate classes for this range",
      }),
    );

    expect(onGenerate).toHaveBeenCalledWith({});
  });

  it("shows a failure state and retries", async () => {
    const fetchMock = vi.fn(async () => {
      return {
        ok: false,
        status: 503,
        json: async () => ({
          error: {
            code: "database_not_configured",
            message: "No database is configured.",
          },
        }),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPanel();

    expect(await screen.findByText("No database is configured.")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("refetches when the reload token changes", async () => {
    const urls = installFetch(makeSummary());
    const { rerender } = render(
      <AttendanceSummaryPanel
        semester={SEMESTER}
        asOf={AS_OF}
        monthRange={{}}
        reloadToken={0}
        generationPending={false}
        onGenerate={() => {}}
      />,
    );

    await waitFor(() => expect(urls).toHaveLength(1));

    rerender(
      <AttendanceSummaryPanel
        semester={SEMESTER}
        asOf={AS_OF}
        monthRange={{}}
        reloadToken={1}
        generationPending={false}
        onGenerate={() => {}}
      />,
    );

    await waitFor(() => expect(urls).toHaveLength(2));
  });

  it("states the generated-only limitation", async () => {
    installFetch(makeSummary());

    renderPanel();

    expect(
      await screen.findByText(
        /Counts include only dated classes that have been generated for this range/,
      ),
    ).toBeTruthy();
  });
});
