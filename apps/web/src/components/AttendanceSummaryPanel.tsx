import { useEffect, useState } from "react";
import type {
  AttendanceSubjectSummary,
  AttendanceSummary,
  AttendanceTargetSummary,
  Semester,
} from "@gpa/shared";
import { ApiRequestError } from "../api/client";
import { getAttendanceSummary } from "../api/attendance";

type SummaryView =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly summary: AttendanceSummary }
  | { readonly kind: "error"; readonly message: string };

type SummaryScope = "semester" | "month";

export interface AttendanceSummaryPanelProps {
  readonly semester: Semester;
  /** The student's local calendar date (D034); never inferred by the server. */
  readonly asOf: string;
  readonly monthRange: {
    readonly fromDate?: string;
    readonly toDate?: string;
  };
  readonly reloadToken: number;
  readonly generationPending: boolean;
  readonly onGenerate: (range: {
    readonly fromDate?: string;
    readonly toDate?: string;
  }) => void;
}

function formatPercentage(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}

function parseTarget(input: string): number | undefined {
  const trimmed = input.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value >= 1 && value <= 100 ? value : undefined;
}

function targetCopy(
  target: AttendanceTargetSummary,
  totals: AttendanceSummary["totals"],
): { readonly headline: string; readonly detail: string | null } {
  const percent = `${target.percent}%`;
  const remaining = totals.remainingPotentialCount;

  if (target.state === "no_data") {
    return {
      headline: "No attendance data for this range yet.",
      detail:
        totals.totalOccurrenceCount === 0
          ? "No dated classes found — generate classes first."
          : totals.cancelledCount === totals.totalOccurrenceCount
            ? "All classes in this range are cancelled."
            : null,
    };
  }

  if (target.state === "achieved") {
    return {
      headline: `Target secured — you can miss all ${remaining} remaining class${remaining === 1 ? "" : "es"} and stay at or above ${percent}.`,
      detail: `Best possible: ${formatPercentage(target.maxPossiblePercentage)}.`,
    };
  }

  if (target.state === "reachable") {
    const needed = target.neededToReach ?? 0;
    const canMiss = target.canMiss ?? 0;

    if (target.currentlyAtOrAboveTarget) {
      return {
        headline: `Currently above target, not yet secured. If all ${remaining} remaining classes are recorded, keep at least ${needed} present — you can miss ${canMiss}.`,
        detail: null,
      };
    }

    return {
      headline: `Needs at least ${needed} of the ${remaining} remaining classes present to reach ${percent} (${canMiss} could be recorded absent).`,
      detail: null,
    };
  }

  return {
    headline: `${percent} can no longer be reached this semester — even if all ${remaining} remaining classes are present, the best possible is ${formatPercentage(target.maxPossiblePercentage)}.`,
    detail: null,
  };
}

function SubjectRow({
  subject,
}: {
  readonly subject: AttendanceSubjectSummary;
}) {
  const { totals } = subject;

  return (
    <li className="flex flex-col gap-1 border-t border-slate-800 pt-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-slate-200">
          {subject.subjectName}
        </p>
        <p className="text-xs text-slate-400">
          {totals.presentCount} of {totals.markedCount} marked ·{" "}
          {totals.excusedCount} excused · {totals.unmarkedCount} unmarked ·{" "}
          {totals.upcomingCount} upcoming
        </p>
      </div>
      <p className="text-sm font-semibold text-slate-200">
        {formatPercentage(totals.attendancePercentage)}
        <span className="ml-2 text-xs font-normal text-slate-400">
          excused-inclusive{" "}
          {formatPercentage(totals.excusedInclusivePercentage)}
        </span>
      </p>
    </li>
  );
}

/**
 * Attendance summary for a range (D038).
 *
 * Percentages are strict: excused classes stay in the denominator but not
 * the numerator. Unmarked and cancelled classes are reported, never
 * counted as absences. The panel states plainly that only generated
 * occurrences are counted and offers the existing generate action.
 */
export default function AttendanceSummaryPanel({
  semester,
  asOf,
  monthRange,
  reloadToken,
  generationPending,
  onGenerate,
}: AttendanceSummaryPanelProps) {
  const [scope, setScope] = useState<SummaryScope>("semester");
  const [targetInput, setTargetInput] = useState("75");
  const [retryToken, setRetryToken] = useState(0);

  const monthFrom = monthRange.fromDate;
  const monthTo = monthRange.toDate;

  // The fetched result is keyed by request, so a changed scope, target, or
  // reload token renders as loading without setting state inside the effect.
  const requestKey = JSON.stringify({
    semesterId: semester.id,
    asOf,
    scope,
    monthFrom: monthFrom ?? null,
    monthTo: monthTo ?? null,
    targetInput,
    reloadToken,
    retryToken,
  });
  const [result, setResult] = useState<{
    readonly key: string;
    readonly view: SummaryView;
  } | null>(null);
  const view: SummaryView =
    result !== null && result.key === requestKey
      ? result.view
      : { kind: "loading" };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const target = parseTarget(targetInput);
    const range =
      scope === "month" && monthFrom !== undefined && monthTo !== undefined
        ? { fromDate: monthFrom, toDate: monthTo }
        : {};

    getAttendanceSummary(
      semester.id,
      {
        asOf,
        ...range,
        ...(target === undefined ? {} : { target }),
      },
      controller.signal,
    )
      .then((summary) => {
        if (active) {
          setResult({ key: requestKey, view: { kind: "ready", summary } });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setResult({
            key: requestKey,
            view: {
              kind: "error",
              message:
                error instanceof ApiRequestError
                  ? error.message
                  : "Could not load the attendance summary.",
            },
          });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [requestKey, semester.id, asOf, scope, monthFrom, monthTo, targetInput]);

  const summary = view.kind === "ready" ? view.summary : null;
  const totals = summary?.totals ?? null;
  const copy =
    summary !== null && summary.target !== null
      ? targetCopy(summary.target, summary.totals)
      : null;
  const targetValid = parseTarget(targetInput) !== undefined;

  return (
    <section
      aria-labelledby="attendance-summary-heading"
      className="mt-6 rounded-xl border border-slate-800 bg-slate-900/40 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2
            id="attendance-summary-heading"
            className="text-sm font-semibold text-slate-200"
          >
            Attendance summary
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Strict percentage: present ÷ marked. Excused stays in the
            denominator but not the numerator.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div
            role="group"
            aria-label="Summary range"
            className="flex overflow-hidden rounded-lg border border-slate-700"
          >
            <button
              type="button"
              aria-pressed={scope === "semester"}
              onClick={() => setScope("semester")}
              className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                scope === "semester"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              Whole semester
            </button>
            <button
              type="button"
              aria-pressed={scope === "month"}
              onClick={() => setScope("month")}
              className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                scope === "month"
                  ? "bg-indigo-500/20 text-indigo-200"
                  : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              This month
            </button>
          </div>

          <div className="flex flex-col">
            <label
              htmlFor="attendance-target"
              className="text-xs font-medium text-slate-400"
            >
              Target %
            </label>
            <input
              id="attendance-target"
              type="number"
              min={1}
              max={100}
              step={1}
              value={targetInput}
              onChange={(event) => setTargetInput(event.target.value)}
              className="mt-1 w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400"
            />
          </div>
        </div>
      </div>

      <p className="mt-3 text-xs text-slate-500">
        As of {asOf}. Counts include only dated classes that have been generated
        for this range; cancelled classes are excluded entirely.
      </p>

      {!targetValid ? (
        <p className="mt-2 text-xs text-amber-300">
          Enter a whole number from 1 to 100 to project a target.
        </p>
      ) : null}

      {view.kind === "loading" ? (
        <p
          role="status"
          aria-busy="true"
          className="mt-4 text-sm text-slate-400"
        >
          Loading attendance summary…
        </p>
      ) : view.kind === "error" ? (
        <div className="mt-4">
          <p role="alert" className="text-sm text-rose-300">
            {view.message}
          </p>
          <button
            type="button"
            onClick={() => setRetryToken((token) => token + 1)}
            className="mt-2 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Retry
          </button>
        </div>
      ) : totals !== null && summary !== null ? (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-baseline gap-3">
            <p className="text-3xl font-semibold text-white">
              {formatPercentage(totals.attendancePercentage)}
            </p>
            <p className="text-xs text-slate-400">
              {totals.markedCount === 0
                ? "No classes marked yet in this range"
                : `Present ${totals.presentCount} of ${totals.markedCount} marked · excused-inclusive ${formatPercentage(totals.excusedInclusivePercentage)}`}
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              { label: "Marked", value: totals.markedCount },
              { label: "Unmarked classes", value: totals.unmarkedCount },
              { label: "Upcoming", value: totals.upcomingCount },
              { label: "Cancelled", value: totals.cancelledCount },
              {
                label: "Remaining potential",
                value: totals.remainingPotentialCount,
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2"
              >
                <dt className="text-[11px] uppercase tracking-wide text-slate-500">
                  {item.label}
                </dt>
                <dd className="text-sm font-semibold text-slate-200">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>

          {copy !== null ? (
            <div className="rounded-lg border border-slate-700 bg-slate-950/50 px-4 py-3">
              <p className="text-sm text-slate-200">{copy.headline}</p>
              {copy.detail !== null ? (
                <p className="mt-1 text-xs text-slate-400">{copy.detail}</p>
              ) : null}
              <p className="mt-2 text-xs text-slate-500">
                Assumes every remaining potential class is eventually recorded.
                Unmarked classes count as neither present nor absent.
              </p>
            </div>
          ) : null}

          {summary.subjects.length === 0 ? (
            <p className="text-sm text-slate-400">
              No dated classes in this range yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {summary.subjects.map((subject) => (
                <SubjectRow key={subject.subjectId} subject={subject} />
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onGenerate(scope === "month" ? monthRange : {})}
              disabled={
                generationPending ||
                (scope === "semester" &&
                  (semester.startDate === null || semester.endDate === null))
              }
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generationPending
                ? "Generating…"
                : "Generate classes for this range"}
            </button>
            <span className="text-xs text-slate-500">
              Generating adds dated classes; it never changes a recorded mark.
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
