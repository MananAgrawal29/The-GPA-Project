import type { AttendanceRecordHistory, AttendanceStatus } from "@gpa/shared";

/**
 * Expandable timeline of one occurrence's append-only attendance history.
 *
 * This component is presentational: the calendar page owns the per-occurrence
 * cache, expansion state, fetching, cancellation and invalidation, so cached
 * history survives the day panel being closed or another date being shown.
 *
 * The API returns entries oldest first (`changedAt`, then `id`); this panel
 * keeps that order and never reorders them.
 */

/** How one occurrence's cached history should be rendered. */
export type AttendanceHistoryView =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly history: readonly AttendanceRecordHistory[];
    }
  | { readonly kind: "error"; readonly message: string };

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  excused: "Excused",
};

// No explicit locale: timestamps follow the viewer's default locale.
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

/**
 * A human-readable local date and time for an ISO instant, or `null` when the
 * value cannot be read as a date. Callers render a fallback instead of letting
 * `Intl` throw during render.
 */
function formatHistoryTimestamp(iso: string): string | null {
  const instant = new Date(iso);

  if (Number.isNaN(instant.getTime())) {
    return null;
  }

  return `${dateFormatter.format(instant)} · ${timeFormatter.format(instant)}`;
}

/**
 * The status sentence for one entry, or `null` when the status did not move.
 *
 * A note-only correction has equal previous and new statuses; saying
 * "Changed Present to Present" would be confusing, so that entry shows only
 * its note transition.
 */
function statusSentence(entry: AttendanceRecordHistory): string | null {
  if (entry.previousStatus === null) {
    return `Marked ${STATUS_LABELS[entry.newStatus]}`;
  }

  if (entry.previousStatus === entry.newStatus) {
    return null;
  }

  return `Changed ${STATUS_LABELS[entry.previousStatus]} to ${STATUS_LABELS[entry.newStatus]}`;
}

/**
 * Treats an empty or whitespace-only note as absent, so a malformed value can
 * never render "Note added: " with nothing after it. Server validation is
 * unchanged; this is only a rendering safeguard.
 */
function normalizeNote(note: string | null): string | null {
  if (note === null) return null;

  const trimmed = note.trim();
  return trimmed === "" ? null : trimmed;
}

interface NoteTransition {
  readonly visible: string;
  /** Extra wording for screen readers; already included in the visible text. */
  readonly accessible: string | null;
}

/**
 * Describes how the note changed, or `null` when it did not.
 *
 * A changed note keeps both values: "Note changed" is visible, and the old
 * and new text is available through the accessible description instead of
 * being dropped.
 */
function noteTransition(entry: AttendanceRecordHistory): NoteTransition | null {
  const previous = normalizeNote(entry.previousNote);
  const next = normalizeNote(entry.newNote);

  if (previous === null) {
    return next === null
      ? null
      : { visible: `Note added: ${next}`, accessible: null };
  }

  if (next === null) {
    return {
      visible: "Note cleared",
      accessible: `Previous note: ${previous}`,
    };
  }

  if (previous === next) {
    return null;
  }

  return {
    visible: "Note changed",
    accessible: `From “${previous}” to “${next}”`,
  };
}

export interface AttendanceHistoryProps {
  readonly subjectName: string;
  readonly occurrenceId: string;
  readonly expanded: boolean;
  readonly view: AttendanceHistoryView;
  readonly onToggle: () => void;
  readonly onRetry: () => void;
}

export default function AttendanceHistory({
  subjectName,
  occurrenceId,
  expanded,
  view,
  onToggle,
  onRetry,
}: AttendanceHistoryProps) {
  const panelId = `attendance-history-${occurrenceId}`;
  const count = view.kind === "ready" ? view.history.length : null;
  const loading = expanded && view.kind === "loading";
  const label = `Attendance history for ${subjectName}${
    count === null ? "" : ` (${count})`
  }`;

  return (
    <div className="mt-2 border-t border-slate-800 pt-2">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={label}
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-xs font-medium text-slate-300 transition-colors hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
      >
        <span aria-hidden="true" className="text-[10px] text-slate-500">
          {expanded ? "▾" : "▸"}
        </span>
        Attendance history{count === null ? "" : ` (${count})`}
      </button>

      {/*
        This live region is mounted with the row, so inserting the loading text
        when the disclosure expands is announced. It is the only status region
        for this panel, which avoids a duplicate announcement.
      */}
      <p
        role="status"
        className={loading ? "mt-2 text-xs text-slate-400" : "sr-only"}
      >
        {loading ? "Loading attendance history…" : ""}
      </p>

      <div id={panelId} hidden={!expanded} aria-busy={loading} className="mt-2">
        {!expanded || view.kind === "loading" ? null : view.kind === "error" ? (
          <div>
            <p role="alert" className="text-xs text-rose-300">
              {view.message}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
            >
              Retry
            </button>
          </div>
        ) : view.history.length === 0 ? (
          <p className="text-xs text-slate-400">
            No attendance history recorded yet.
          </p>
        ) : (
          <ol className="space-y-3 border-l border-slate-700 pl-3">
            {view.history.map((entry) => {
              const status = statusSentence(entry);
              const note = noteTransition(entry);
              const timestamp = formatHistoryTimestamp(entry.changedAt);
              // History is owner-scoped, so an entry actor matching the record
              // owner is this user. No actor identifier is ever displayed.
              const actor = entry.actorUserId === entry.userId ? "You" : null;

              return (
                <li key={entry.id} className="min-w-0">
                  {status === null && note === null ? (
                    <p className="text-xs font-medium break-words text-slate-200">
                      No change recorded
                    </p>
                  ) : status === null ? null : (
                    <p className="text-xs font-medium break-words text-slate-200">
                      {status}
                    </p>
                  )}
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {timestamp === null ? (
                      <span>Time unavailable</span>
                    ) : (
                      <time dateTime={entry.changedAt}>{timestamp}</time>
                    )}
                    {actor === null ? null : <span> · {actor}</span>}
                  </p>
                  {note === null ? null : (
                    <p className="mt-1 text-xs leading-relaxed break-words text-slate-400">
                      {note.visible}
                      {note.accessible === null ? null : (
                        <span className="sr-only"> {note.accessible}</span>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
