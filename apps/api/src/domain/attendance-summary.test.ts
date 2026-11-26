import { describe, expect, it } from "vitest";
import {
  buildAttendanceTotals,
  ceilingDivide,
  computeAttendanceTarget,
  emptyAttendanceCounts,
  parseAttendanceSummaryFilter,
  resolveAttendanceSummaryRange,
  sumAttendanceCounts,
  type AttendanceCounts,
} from "./attendance-summary.js";

interface TotalsSpec {
  readonly present?: number;
  readonly absent?: number;
  readonly excused?: number;
  readonly unmarked?: number;
  readonly upcoming?: number;
  readonly cancelled?: number;
  readonly markedCancelled?: number;
}

function counts(spec: TotalsSpec): AttendanceCounts {
  const present = spec.present ?? 0;
  const absent = spec.absent ?? 0;
  const excused = spec.excused ?? 0;
  const unmarked = spec.unmarked ?? 0;
  const upcoming = spec.upcoming ?? 0;
  const cancelled = spec.cancelled ?? 0;
  const markedLocal = present + absent + excused;
  const held = markedLocal + unmarked;

  return {
    totalOccurrenceCount: held + upcoming + cancelled,
    heldCount: held,
    upcomingCount: upcoming,
    cancelledCount: cancelled,
    markedCount: markedLocal,
    presentCount: present,
    absentCount: absent,
    excusedCount: excused,
    markedCancelledCount: spec.markedCancelled ?? 0,
  };
}

function totalsOf(spec: TotalsSpec) {
  return buildAttendanceTotals(counts(spec));
}

describe("attendance summary totals", () => {
  it("keeps the four occurrence-count invariants", () => {
    const totals = totalsOf({
      present: 14,
      absent: 3,
      excused: 1,
      unmarked: 2,
      upcoming: 2,
      cancelled: 3,
      markedCancelled: 2,
    });

    expect(totals.totalOccurrenceCount).toBe(
      totals.heldCount + totals.upcomingCount + totals.cancelledCount,
    );
    expect(totals.heldCount).toBe(totals.markedCount + totals.unmarkedCount);
    expect(totals.markedCount).toBe(
      totals.presentCount + totals.absentCount + totals.excusedCount,
    );
    expect(totals.remainingPotentialCount).toBe(
      totals.unmarkedCount + totals.upcomingCount,
    );

    // The record diagnostic never enters an occurrence equation.
    expect(totals.markedCancelledCount).toBe(2);
    expect(totals.totalOccurrenceCount).toBe(25);
  });

  it("computes the strict and excused-inclusive percentages", () => {
    const totals = totalsOf({ present: 14, absent: 3, excused: 1 });

    expect(totals.attendancePercentage).toBe(77.78);
    expect(totals.excusedInclusivePercentage).toBe(83.33);
  });

  it("returns exactly the documented count and percentage keys", () => {
    const totals = buildAttendanceTotals({
      ...counts({ present: 1 }),
      subjectId: "00000000-0000-4000-8000-000000000101",
      subjectName: "Physics",
    } as never);

    expect(Object.keys(totals).sort()).toEqual([
      "absentCount",
      "attendancePercentage",
      "cancelledCount",
      "excusedCount",
      "excusedInclusivePercentage",
      "heldCount",
      "markedCancelledCount",
      "markedCount",
      "presentCount",
      "remainingPotentialCount",
      "totalOccurrenceCount",
      "unmarkedCount",
      "upcomingCount",
    ]);
  });

  it("returns null percentages when nothing is marked", () => {
    const totals = totalsOf({ unmarked: 5, upcoming: 2 });

    expect(totals.markedCount).toBe(0);
    expect(totals.attendancePercentage).toBeNull();
    expect(totals.excusedInclusivePercentage).toBeNull();
  });

  it("keeps an excused-only subject at 0% strict and 100% inclusive", () => {
    const totals = totalsOf({ excused: 4 });

    expect(totals.attendancePercentage).toBe(0);
    expect(totals.excusedInclusivePercentage).toBe(100);
  });

  it("sums subject rows field by field", () => {
    const physics = counts({ present: 4, absent: 1, unmarked: 2, upcoming: 1 });
    const chemistry = counts({ present: 1, excused: 2, cancelled: 3 });
    const totals = sumAttendanceCounts([physics, chemistry]);

    expect(totals.presentCount).toBe(5);
    expect(totals.absentCount).toBe(1);
    expect(totals.excusedCount).toBe(2);
    expect(totals.markedCount).toBe(8);
    expect(totals.cancelledCount).toBe(3);
    expect(totals.upcomingCount).toBe(1);
    expect(totals.totalOccurrenceCount).toBe(
      physics.totalOccurrenceCount + chemistry.totalOccurrenceCount,
    );
  });

  it("sums an empty list to zero counts and null percentages", () => {
    const totals = buildAttendanceTotals(sumAttendanceCounts([]));

    expect(totals).toEqual({
      ...emptyAttendanceCounts(),
      unmarkedCount: 0,
      remainingPotentialCount: 0,
      attendancePercentage: null,
      excusedInclusivePercentage: null,
    });
  });
});

describe("ceilingDivide", () => {
  it("rounds a positive numerator up", () => {
    expect(ceilingDivide(1, 100)).toBe(1);
    expect(ceilingDivide(100, 100)).toBe(1);
    expect(ceilingDivide(101, 100)).toBe(2);
  });

  it("returns zero for zero and handles negatives", () => {
    expect(ceilingDivide(0, 100)).toBe(0);
    expect(ceilingDivide(-1, 100)).toBe(-0);
    expect(ceilingDivide(-150, 100)).toBe(-1);
    expect(ceilingDivide(-200, 100)).toBe(-2);
  });
});

describe("attendance target states", () => {
  it("reports no_data when nothing is marked and nothing remains", () => {
    const target = computeAttendanceTarget(
      buildAttendanceTotals({ ...emptyAttendanceCounts() }),
      75,
    );

    expect(target.state).toBe("no_data");
    expect(target.currentlyAtOrAboveTarget).toBe(false);
    expect(target.maxPossiblePercentage).toBeNull();
    expect(target.neededToReach).toBeNull();
    expect(target.canMiss).toBeNull();
  });

  it("counts unmarked and upcoming classes as remaining potential", () => {
    const target = computeAttendanceTarget(
      totalsOf({
        present: 14,
        absent: 3,
        excused: 1,
        unmarked: 2,
        upcoming: 2,
      }),
      75,
    );

    expect(target.state).toBe("reachable");
    expect(target.currentlyAtOrAboveTarget).toBe(true);
    expect(target.maxPossiblePercentage).toBe(81.82);
    expect(target.neededToReach).toBe(3);
    expect(target.canMiss).toBe(1);
  });

  it("is not achieved merely because the current percentage is above target", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 20, upcoming: 10 }),
      75,
    );

    expect(target.currentlyAtOrAboveTarget).toBe(true);
    expect(target.state).toBe("reachable");
    expect(target.neededToReach).toBe(3);
    expect(target.canMiss).toBe(7);
  });

  it("is reachable from nothing but unmarked classes", () => {
    const target = computeAttendanceTarget(totalsOf({ unmarked: 10 }), 75);

    expect(target.state).toBe("reachable");
    expect(target.currentlyAtOrAboveTarget).toBe(false);
    expect(target.maxPossiblePercentage).toBe(100);
    expect(target.neededToReach).toBe(8);
    expect(target.canMiss).toBe(2);
  });

  it("reports unreachable when every remaining class cannot close the gap", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 10, absent: 30, upcoming: 5 }),
      75,
    );

    expect(target.state).toBe("unreachable");
    expect(target.maxPossiblePercentage).toBe(33.33);
    expect(target.neededToReach).toBeNull();
    expect(target.canMiss).toBeNull();
  });

  it("is achieved when even missing every remaining class stays on target", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 36, absent: 4, upcoming: 4 }),
      75,
    );

    expect(target.state).toBe("achieved");
    expect(target.maxPossiblePercentage).toBe(90.91);
    expect(target.neededToReach).toBe(0);
    expect(target.canMiss).toBe(4);
  });

  it("handles xmin = 0 as achieved", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 9, absent: 1, upcoming: 2 }),
      75,
    );

    expect(target.maxPossiblePercentage).toBe(91.67);
    expect(target.state).toBe("achieved");
    expect(target.neededToReach).toBe(0);
    expect(target.canMiss).toBe(2);
  });

  it("handles xmin = R as reachable with no slack", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 7, absent: 3, upcoming: 2 }),
      75,
    );

    expect(target.maxPossiblePercentage).toBe(75);
    expect(target.state).toBe("reachable");
    expect(target.neededToReach).toBe(2);
    expect(target.canMiss).toBe(0);
  });

  it("handles xmin = R + 1 as unreachable", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 6, absent: 4, upcoming: 2 }),
      75,
    );

    expect(target.state).toBe("unreachable");
    expect(target.maxPossiblePercentage).toBe(66.67);
  });

  it("treats a secured target with no remaining classes as achieved", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 16, absent: 4 }),
      75,
    );

    expect(target.state).toBe("achieved");
    expect(target.maxPossiblePercentage).toBe(80);
    expect(target.neededToReach).toBe(0);
    expect(target.canMiss).toBe(0);
  });

  it("treats a missed target with no remaining classes as unreachable", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 12, absent: 8 }),
      75,
    );

    expect(target.state).toBe("unreachable");
    expect(target.maxPossiblePercentage).toBe(60);
    expect(target.neededToReach).toBeNull();
    expect(target.canMiss).toBeNull();
  });

  it("refuses 100% once an excused class exists", () => {
    const target = computeAttendanceTarget(
      totalsOf({ present: 4, excused: 1, upcoming: 10 }),
      100,
    );

    expect(target.state).toBe("unreachable");
    expect(target.maxPossiblePercentage).toBe(93.33);
  });

  it("accepts target 1 for a single remaining class", () => {
    const target = computeAttendanceTarget(totalsOf({ upcoming: 1 }), 1);

    expect(target.state).toBe("reachable");
    expect(target.neededToReach).toBe(1);
    expect(target.canMiss).toBe(0);
  });

  it("accepts target 99 and 100 at the boundaries", () => {
    const at99 = computeAttendanceTarget(
      totalsOf({ present: 99, absent: 1 }),
      99,
    );
    expect(at99.state).toBe("achieved");
    expect(at99.maxPossiblePercentage).toBe(99);

    const at100 = computeAttendanceTarget(totalsOf({ present: 10 }), 100);
    expect(at100.state).toBe("achieved");
    expect(at100.canMiss).toBe(0);
  });

  it("keeps neededToReach + canMiss equal to remaining when computable", () => {
    const cases: TotalsSpec[] = [
      { present: 14, absent: 3, excused: 1, unmarked: 2, upcoming: 2 },
      { present: 20, upcoming: 10 },
      { unmarked: 10 },
      { present: 36, absent: 4, upcoming: 4 },
      { present: 3, absent: 1, unmarked: 1, upcoming: 1 },
    ];

    for (const spec of cases) {
      const totals = totalsOf(spec);
      const target = computeAttendanceTarget(totals, 75);

      if (target.neededToReach !== null && target.canMiss !== null) {
        expect(target.neededToReach + target.canMiss).toBe(
          totals.remainingPotentialCount,
        );
      }
    }
  });

  it("agrees with the reachability inequality on randomized counts", () => {
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };

    for (let index = 0; index < 300; index += 1) {
      const present = next() % 40;
      const absent = next() % 15;
      const excused = next() % 5;
      const unmarked = next() % 12;
      const upcoming = next() % 12;
      const percent = 1 + (next() % 100);
      const totals = totalsOf({ present, absent, excused, unmarked, upcoming });
      const remaining = totals.remainingPotentialCount;
      const eventual = totals.markedCount + remaining;
      const target = computeAttendanceTarget(totals, percent);

      if (totals.markedCount === 0 && remaining === 0) {
        expect(target.state).toBe("no_data");
        continue;
      }

      const possible =
        (totals.presentCount + remaining) * 100 >= percent * eventual;
      expect(target.state === "unreachable").toBe(!possible);
      expect(target.neededToReach === null).toBe(!possible);

      if (target.neededToReach !== null) {
        expect(target.neededToReach).toBeLessThanOrEqual(remaining);
      }
    }
  });
});

describe("parseAttendanceSummaryFilter", () => {
  it("requires asOf", () => {
    const parsed = parseAttendanceSummaryFilter({});

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues[0]?.path).toBe("asOf");
    }
  });

  it("rejects an invalid asOf", () => {
    const parsed = parseAttendanceSummaryFilter({ asOf: "2026-13-01" });

    expect(parsed.ok).toBe(false);
  });

  it("accepts a valid filter and coerces the target", () => {
    const parsed = parseAttendanceSummaryFilter({
      asOf: "2026-11-26",
      from: "2026-07-01",
      to: "2026-11-30",
      target: "75",
    });

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.filter).toEqual({
        asOf: "2026-11-26",
        fromDate: "2026-07-01",
        toDate: "2026-11-30",
        target: 75,
      });
    }
  });

  it("rejects a one-sided range", () => {
    for (const query of [
      { asOf: "2026-11-26", from: "2026-07-01" },
      { asOf: "2026-11-26", to: "2026-11-30" },
    ]) {
      const parsed = parseAttendanceSummaryFilter(query);
      expect(parsed.ok).toBe(false);
    }
  });

  it("rejects out-of-range and non-integer targets", () => {
    for (const target of ["0", "101", "75.5", "-5", "abc", ""]) {
      const parsed = parseAttendanceSummaryFilter({
        asOf: "2026-11-26",
        target,
      });
      expect(parsed.ok).toBe(false);
    }
  });

  it("accepts target 1, 99, and 100", () => {
    for (const target of ["1", "99", "100"]) {
      const parsed = parseAttendanceSummaryFilter({
        asOf: "2026-11-26",
        target,
      });
      expect(parsed.ok).toBe(true);
    }
  });

  it("rejects an invalid subject id", () => {
    const parsed = parseAttendanceSummaryFilter({
      asOf: "2026-11-26",
      subjectId: "not-a-uuid",
    });

    expect(parsed.ok).toBe(false);
  });
});

describe("resolveAttendanceSummaryRange", () => {
  const dated = { startDate: "2026-07-01", endDate: "2026-11-30" };

  it("uses the semester dates when no range is supplied", () => {
    const range = resolveAttendanceSummaryRange({}, dated);

    expect(range).toEqual({
      ok: true,
      fromDate: "2026-07-01",
      toDate: "2026-11-30",
    });
  });

  it("refuses an undated semester without an explicit range", () => {
    for (const window of [
      { startDate: null, endDate: null },
      { startDate: "2026-07-01", endDate: null },
      { startDate: null, endDate: "2026-11-30" },
    ]) {
      const range = resolveAttendanceSummaryRange({}, window);

      expect(range.ok).toBe(false);
      if (!range.ok) {
        expect(range.code).toBe("semester_dates_required");
      }
    }
  });

  it("allows an explicit range for an undated semester", () => {
    const range = resolveAttendanceSummaryRange(
      { fromDate: "2026-07-01", toDate: "2026-07-31" },
      { startDate: null, endDate: null },
    );

    expect(range).toEqual({
      ok: true,
      fromDate: "2026-07-01",
      toDate: "2026-07-31",
    });
  });

  it("clamps explicit bounds to the semester dates", () => {
    const range = resolveAttendanceSummaryRange(
      { fromDate: "2026-06-01", toDate: "2026-12-31" },
      dated,
    );

    expect(range).toEqual({
      ok: true,
      fromDate: "2026-07-01",
      toDate: "2026-11-30",
    });
  });

  it("rejects a reversed range", () => {
    const range = resolveAttendanceSummaryRange(
      { fromDate: "2026-08-01", toDate: "2026-07-01" },
      dated,
    );

    expect(range.ok).toBe(false);
    if (!range.ok) {
      expect(range.code).toBe("validation_failed");
      expect(range.issues[0]?.path).toBe("toDate");
    }
  });

  it("rejects a range that does not overlap the semester", () => {
    const range = resolveAttendanceSummaryRange(
      { fromDate: "2025-01-01", toDate: "2025-02-01" },
      dated,
    );

    expect(range.ok).toBe(false);
    if (!range.ok) {
      expect(range.message).toContain("does not overlap");
    }
  });
});
