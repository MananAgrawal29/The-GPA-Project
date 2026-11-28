import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import type { FieldIssue } from "@gpa/shared";
import type { AuthBoundary } from "./auth/session.js";
import type { Database } from "./db/client.js";
import { createTask, listTasks } from "./db/task-repository.js";
import { TaskValidationError } from "./domain/task.js";

/**
 * The task endpoints exposed by P22.
 *
 * P22 is capture and the inbox only. There is deliberately no detail,
 * update, completion, archive, restore, or delete route: those are P23's
 * scope, and an endpoint with no consumer would be untested surface.
 *
 * A task is addressed as a collection and never carries an owner: the
 * owner comes from the verified session, and the repository repeats the
 * scope in SQL rather than trusting the handler.
 */

interface RequestContext {
  readonly userId: string;
  readonly database: Database;
}

type Handler = (
  request: Request,
  response: Response,
  context: RequestContext,
) => Promise<void>;

export interface TaskRoutesOptions {
  readonly auth: AuthBoundary;
  readonly database: Database | undefined;
}

/**
 * The P22 capture contract: a title, and nothing else.
 *
 * P21's `createTaskInputSchema` describes every field a task can hold and
 * defaults the rest. That is the right contract for the repository, but
 * it is wider than P22 exposes, so this route narrows it to one strict
 * field instead of changing the shared schema. A strict object means an
 * unknown field is refused rather than silently dropped, so a request
 * that tries to set `status`, an owner id, or a P24/P25 planning field
 * gets a 422 instead of a task with unexpected defaults.
 *
 * The rules themselves are the P21 ones (trimmed, 1--200 characters),
 * repeated here only because the accepted shape differs.
 */
const quickAddTaskInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(200, "Title must be 200 characters or fewer."),
});

function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
  issues?: readonly FieldIssue[],
): void {
  response.status(status).json({
    error: {
      code,
      message,
      ...(issues === undefined ? {} : { issues }),
    },
  });
}

function toFieldIssues(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): FieldIssue[] {
  return issues.map((issue) => ({
    path: String(issue.path[0] ?? "input"),
    message: issue.message,
  }));
}

export function registerTaskRoutes(
  app: Express,
  options: TaskRoutesOptions,
): void {
  const { auth, database } = options;

  const guarded =
    (handler: Handler): RequestHandler =>
    async (request, response) => {
      if (!auth.configured) {
        sendError(
          response,
          503,
          "auth_not_configured",
          "Sign-in is not configured on this server, so personal data is unavailable.",
        );
        return;
      }

      if (database === undefined) {
        sendError(
          response,
          503,
          "database_not_configured",
          "No database is configured on this server, so personal data is unavailable.",
        );
        return;
      }

      const resolved = auth.resolveUserId(request);
      const userId = resolved?.trim() ?? "";

      if (userId === "") {
        sendError(response, 401, "unauthenticated", "Sign in to continue.");
        return;
      }

      try {
        await handler(request, response, { userId, database });
      } catch (error) {
        if (error instanceof TaskValidationError) {
          sendError(
            response,
            422,
            "validation_failed",
            "Some of those details are not valid.",
            error.issues,
          );
          return;
        }

        throw error;
      }
    };

  // The inbox: every live task the owner has, newest first.
  //
  // No status, date, priority, or academic filter is offered. P23 owns the
  // inbox/today/upcoming/overdue/completed views, and `listTasks` already
  // hides archived rows and orders by `created_at` then `id`.
  app.get(
    "/tasks",
    guarded(async (_request, response, { userId, database }) => {
      const tasks = await listTasks(database, userId);
      response.status(200).json({ tasks });
    }),
  );

  // Quick capture: a title is the only accepted input.
  //
  // The repository applies every other default (`inbox` status, `normal`
  // priority, all optional fields null, and a null `completed_at` because
  // the new task is not done), so the created task matches the shared
  // `taskSchema` without this route restating those rules.
  app.post(
    "/tasks",
    guarded(async (request, response, { userId, database }) => {
      // A missing body is an empty object, so a body-less POST reports the
      // missing title rather than crashing on `undefined`.
      const body: unknown = request.body ?? {};
      const parsed = quickAddTaskInputSchema.safeParse(body);

      if (!parsed.success) {
        sendError(
          response,
          422,
          "validation_failed",
          "Some of those details are not valid.",
          toFieldIssues(parsed.error.issues),
        );
        return;
      }

      const task = await createTask(database, userId, parsed.data);

      response.status(201).json({ task });
    }),
  );
}
