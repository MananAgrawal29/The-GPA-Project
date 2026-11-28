import { useId, useState, type FormEvent } from "react";
import { createTaskInputSchema, type FieldIssue } from "@gpa/shared";

interface QuickAddFormProps {
  readonly title: string;
  readonly pending: boolean;
  readonly issues: readonly FieldIssue[];
  readonly error: string | null;
  /**
   * Owned by the page, not by this form, so a draft survives the form
   * being unmounted for the sign-in-required or unavailable states.
   */
  readonly onTitleChange: (title: string) => void;
  /**
   * Captures the task and reports whether it was created. The form keeps
   * the typed title until this resolves `true`, so a refused capture never
   * loses what was typed.
   */
  readonly onSubmit: (title: string) => Promise<boolean>;
}

/**
 * The one-field capture form.
 *
 * A title is the only input: P22's contract is `POST /tasks` with a
 * single `title` field, and planning fields belong to later milestones.
 * The shared create schema is applied before submitting, so a blank or
 * overlong title is refused in the browser exactly as the API refuses it;
 * the API stays authoritative, and a server `422` renders through the
 * same `issues` prop.
 */
export default function QuickAddForm({
  title,
  pending,
  issues,
  error,
  onTitleChange,
  onSubmit,
}: QuickAddFormProps) {
  const [localIssues, setLocalIssues] = useState<readonly FieldIssue[]>([]);
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const allIssues = [...localIssues, ...issues];
  const titleIssue = allIssues.find((issue) => issue.path === "title");
  const describedBy =
    titleIssue === undefined ? hintId : `${hintId} ${errorId}`;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();

    const parsed = createTaskInputSchema.safeParse({ title });

    if (!parsed.success) {
      setLocalIssues(
        parsed.error.issues.map((issue) => ({
          path: String(issue.path[0] ?? "title"),
          message: issue.message,
        })),
      );
      return;
    }

    setLocalIssues([]);
    const created = await onSubmit(parsed.data.title);

    // Clearing only on success is the whole reason this resolves a boolean.
    if (created) {
      onTitleChange("");
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/40 p-5">
      <h2 className="text-sm font-semibold text-slate-200">Quick add</h2>
      <p className="mt-1 text-xs text-slate-500">
        A title is enough. Press Enter to capture it.
      </p>

      {error !== null ? (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-100"
        >
          {error}
        </p>
      ) : null}

      <form onSubmit={(event) => void submit(event)} className="mt-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-sm text-slate-300">
            Task title
          </label>
          <div className="flex flex-wrap gap-3">
            <input
              id={inputId}
              // Autofocus is the point of the screen: land in the field.
              autoFocus
              // `required` is deliberately not set: native constraint
              // validation would silently block the submit and hide the
              // shared schema's message. The title rule is enforced by
              // `createTaskInputSchema`, and `aria-required` keeps the
              // field honest for assistive technology.
              aria-required="true"
              maxLength={200}
              disabled={pending}
              value={title}
              onChange={(event) => {
                // Local issues describe the value that was refused, so they
                // are dropped here; server issues belong to the page and are
                // cleared by `onTitleChange` for the same reason.
                setLocalIssues([]);
                onTitleChange(event.target.value);
              }}
              placeholder="Buy milk"
              aria-invalid={titleIssue !== undefined}
              aria-describedby={describedBy}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-slate-100 placeholder:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={pending}
              className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
            >
              {pending ? "Adding…" : "Add task"}
            </button>
          </div>
          <p id={hintId} className="text-xs text-slate-500">
            1–200 characters. Everything else is added in later screens.
          </p>
          {titleIssue !== undefined ? (
            <p id={errorId} className="text-xs text-rose-300">
              {titleIssue.message}
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}
