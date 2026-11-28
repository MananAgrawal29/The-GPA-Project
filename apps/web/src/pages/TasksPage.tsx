import { Suspense, lazy, useEffect, useState } from "react";
import type { FieldIssue, Task } from "@gpa/shared";
import { ApiRequestError } from "../api/client";
import { createTask, listTasks } from "../api/tasks";
import PageHeader from "../components/PageHeader";
import QuickAddForm from "../components/QuickAddForm";

/**
 * Task capture and the inbox.
 *
 * P22 shows what a fast capture flow needs: one field, a list of every
 * live task, and honest states around them. It deliberately has no
 * detail, edit, complete, archive, planning-field, or academic-link
 * controls, because those are P23--P25 and a control that cannot finish
 * its job is worse than no control.
 *
 * The list is always reloaded from the server after a capture; nothing is
 * inserted optimistically, so the screen never shows a task the API did
 * not return.
 */
const SignIn = lazy(() =>
  import("@clerk/react").then((module) => ({ default: module.SignIn })),
);

const PUBLISHABLE_KEY: string =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? "";

type LoadFailure =
  | { readonly kind: "unavailable"; readonly message: string }
  | { readonly kind: "signInRequired"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

type InboxView =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly tasks: readonly Task[] }
  | LoadFailure;

function failureOf(error: unknown): LoadFailure {
  if (error instanceof ApiRequestError) {
    if (error.status === 401) {
      return { kind: "signInRequired", message: error.message };
    }

    if (error.status === 503) {
      return { kind: "unavailable", message: error.message };
    }

    return { kind: "error", message: error.message };
  }

  return {
    kind: "error",
    message: "Could not reach the API. Check that it is running, then retry.",
  };
}

function capturedOn(iso: string): string {
  return iso.slice(0, 10);
}

function FailurePanel({
  failure,
  onRetry,
}: {
  readonly failure: LoadFailure;
  readonly onRetry: () => void;
}) {
  const title =
    failure.kind === "unavailable"
      ? "Tasks are unavailable"
      : failure.kind === "signInRequired"
        ? "Sign in required"
        : "Could not load tasks";

  const tone =
    failure.kind === "unavailable"
      ? "border-amber-400/30 bg-amber-400/5 text-amber-100"
      : failure.kind === "signInRequired"
        ? "border-slate-800 bg-slate-900/40 text-slate-200"
        : "border-rose-400/30 bg-rose-400/5 text-rose-100";

  return (
    <div
      role={failure.kind === "error" ? "alert" : "status"}
      className={`mt-6 rounded-xl border p-5 ${tone}`}
    >
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-2 text-sm leading-relaxed opacity-80">
        {failure.message}
      </p>

      {failure.kind === "signInRequired" && PUBLISHABLE_KEY !== "" ? (
        <div className="mt-4 max-w-md">
          <Suspense
            fallback={
              <p className="text-sm text-slate-400">Loading sign-in…</p>
            }
          >
            <SignIn />
          </Suspense>
        </div>
      ) : null}

      {failure.kind === "signInRequired" && PUBLISHABLE_KEY === "" ? (
        <p className="mt-3 text-xs opacity-70">
          This build has no Clerk publishable key, so the browser cannot present
          a sign-in form. Set{" "}
          <code className="text-slate-300">VITE_CLERK_PUBLISHABLE_KEY</code> in{" "}
          <code className="text-slate-300">apps/web/.env</code> to enable it.
        </p>
      ) : null}

      {/*
        Retry is offered in every state, including sign-in required: it is
        the only way back to the capture form once a session appears, and
        the page keeps the draft so nothing typed is lost on the way.
      */}
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
      >
        Retry
      </button>
    </div>
  );
}

export default function TasksPage() {
  const [view, setView] = useState<InboxView>({ kind: "loading" });
  const [reloadToken, setReloadToken] = useState(0);
  const [pending, setPending] = useState(false);
  // The draft lives here, not in `QuickAddForm`, so it survives the form
  // unmounting for the sign-in-required and unavailable states.
  const [draft, setDraft] = useState("");
  const [issues, setIssues] = useState<readonly FieldIssue[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    listTasks(controller.signal)
      .then((tasks) => {
        if (!controller.signal.aborted) {
          setView({ kind: "ready", tasks });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setView(failureOf(error));
        }
      });

    return () => controller.abort();
  }, [reloadToken]);

  function changeTitle(next: string): void {
    setDraft(next);
    // A server issue and its form error describe the title that was
    // refused. Editing the title makes them stale, so they go with it.
    setIssues([]);
    setFormError(null);
  }

  async function addTask(title: string): Promise<boolean> {
    setPending(true);
    setIssues([]);
    setFormError(null);
    setNotice(null);

    try {
      const created = await createTask({ title });
      setNotice(`${created.title} was added to your inbox.`);
      // Reload from the server instead of inserting locally.
      setView({ kind: "loading" });
      setReloadToken((token) => token + 1);
      return true;
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 422) {
        setIssues(error.issues);
        setFormError(error.message);
        return false;
      }

      // A capture fails for the same reasons a read does. Reusing the
      // read's mapping keeps the page in its existing sign-in-required or
      // unavailable state instead of inventing a second failure view; the
      // draft is already held here, so it is still there on recovery.
      const failure = failureOf(error);

      if (failure.kind === "signInRequired" || failure.kind === "unavailable") {
        setView(failure);
        return false;
      }

      setFormError(
        error instanceof ApiRequestError
          ? error.message
          : "Could not add the task. Try again.",
      );
      return false;
    } finally {
      setPending(false);
    }
  }

  function retry(): void {
    setView({ kind: "loading" });
    setReloadToken((token) => token + 1);
  }

  const captureHidden =
    view.kind === "signInRequired" || view.kind === "unavailable";

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Capture a task in one line. Only a title is required, and a personal task never needs a subject or a semester."
      />

      {captureHidden ? null : (
        <QuickAddForm
          title={draft}
          pending={pending}
          issues={issues}
          error={formError}
          onTitleChange={changeTitle}
          onSubmit={addTask}
        />
      )}

      {notice !== null ? (
        <p
          role="status"
          className="mt-4 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100"
        >
          {notice}
        </p>
      ) : null}

      <section className="mt-8">
        <div>
          <h2 className="text-sm font-semibold tracking-wide text-slate-300 uppercase">
            Inbox
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Everything captured and not archived, newest first.
          </p>
        </div>

        {view.kind === "loading" ? (
          <p
            role="status"
            aria-busy="true"
            className="mt-6 text-sm text-slate-400"
          >
            Loading tasks…
          </p>
        ) : null}

        {view.kind === "unavailable" ||
        view.kind === "signInRequired" ||
        view.kind === "error" ? (
          <FailurePanel failure={view} onRetry={retry} />
        ) : null}

        {view.kind === "ready" && view.tasks.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-700 bg-slate-900/30 p-6 text-center">
            <p className="text-sm font-medium text-slate-200">
              Nothing captured yet
            </p>
            <p className="mt-2 text-sm text-slate-400">
              Type a title above and press Enter. The task appears here as soon
              as the server confirms it.
            </p>
          </div>
        ) : null}

        {view.kind === "ready" && view.tasks.length > 0 ? (
          <ul aria-label="Task inbox" className="mt-6 flex flex-col gap-3">
            {view.tasks.map((task) => (
              <li
                key={task.id}
                className="rounded-xl border border-slate-800 bg-slate-900/40 p-4"
              >
                <p className="text-sm font-semibold break-words text-white">
                  {task.title}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Captured {capturedOn(task.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </>
  );
}
