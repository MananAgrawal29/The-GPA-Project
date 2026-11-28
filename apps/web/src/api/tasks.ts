import { z } from "zod";
import { createTaskInputSchema, taskSchema, type Task } from "@gpa/shared";
import { request } from "./client";

/**
 * The browser's view of the P22 task API.
 *
 * Two rules hold here, as in every other client: the server is the only
 * source of truth about who the caller is, so no request carries an owner
 * id; and every response is parsed against the shared contract, so a
 * shape change fails loudly instead of rendering a wrong value.
 *
 * The capture payload is narrowed to a title on purpose. P21's
 * `createTaskInputSchema` is used to validate that title, and only the
 * title is sent, so the browser cannot set a status or a planning field
 * that P22 does not expose.
 */
const listResponseSchema = z.object({ tasks: z.array(taskSchema) });
const singleResponseSchema = z.object({ task: taskSchema });

export interface QuickAddTaskInput {
  readonly title: string;
}

export async function listTasks(signal?: AbortSignal): Promise<Task[]> {
  const body = listResponseSchema.parse(
    await request("/tasks", { signal: signal ?? null }),
  );

  return body.tasks;
}

export async function createTask(input: QuickAddTaskInput): Promise<Task> {
  const parsed = createTaskInputSchema.parse({ title: input.title });

  const body = singleResponseSchema.parse(
    await request("/tasks", {
      method: "POST",
      body: JSON.stringify({ title: parsed.title }),
    }),
  );

  return body.task;
}
