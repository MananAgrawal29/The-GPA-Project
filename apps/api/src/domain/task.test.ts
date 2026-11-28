import { describe, expect, it } from "vitest";
import {
  createTaskInputSchema,
  mergeTaskFields,
  normalizeScheduledTime,
  resolveCompletedAt,
  taskInvariantIssues,
  taskPatchSchema,
  type TaskFields,
} from "@gpa/shared";

/**
 * Contract-level tests for the P21 task model.
 *
 * These run without a database and cover the rules the repository relies
 * on: field bounds, trimming, the cross-field invariants, and the single
 * completion-timestamp rule from D039.
 */

function createResult(input: unknown) {
  return createTaskInputSchema.safeParse(input);
}

function issueFields(input: unknown): string[] {
  const result = createResult(input);

  expect(result.success).toBe(false);

  return result.success
    ? []
    : result.error.issues.map((issue) => String(issue.path[0] ?? "task"));
}

function patchResult(input: unknown) {
  return taskPatchSchema.safeParse(input);
}

const FULL_FIELDS: TaskFields = {
  title: "Read chapter 4",
  notes: "Focus on the proofs",
  status: "todo",
  priority: "high",
  dueDate: "2026-12-01",
  scheduledDate: "2026-11-30",
  scheduledTime: "09:05",
  estimatedMinutes: 90,
  semesterId: null,
  subjectId: null,
};

describe("createTaskInputSchema defaults", () => {
  it("accepts a title alone", () => {
    const result = createResult({ title: "Buy milk" });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      title: "Buy milk",
      notes: null,
      status: "inbox",
      priority: "normal",
      dueDate: null,
      scheduledDate: null,
      scheduledTime: null,
      estimatedMinutes: null,
      semesterId: null,
      subjectId: null,
    });
  });

  it("requires a title", () => {
    expect(issueFields({})).toEqual(["title"]);
  });

  it("trims the title and notes", () => {
    const result = createResult({
      title: "  Trim me  ",
      notes: "\t spaced \n",
    });

    expect(result.data?.title).toBe("Trim me");
    expect(result.data?.notes).toBe("spaced");
  });

  it("rejects a title of only whitespace", () => {
    expect(issueFields({ title: "   " })).toEqual(["title"]);
    expect(issueFields({ title: "\t\t" })).toEqual(["title"]);
    expect(issueFields({ title: "\n\n" })).toEqual(["title"]);
    expect(issueFields({ title: " \t\n " })).toEqual(["title"]);
  });

  it("bounds the title at 200 characters", () => {
    expect(createResult({ title: "a".repeat(200) }).success).toBe(true);
    expect(issueFields({ title: "a".repeat(201) })).toEqual(["title"]);
  });

  it("rejects blank notes instead of clearing them", () => {
    expect(issueFields({ title: "x", notes: "" })).toEqual(["notes"]);
    expect(issueFields({ title: "x", notes: "  " })).toEqual(["notes"]);
    expect(issueFields({ title: "x", notes: "\t\n" })).toEqual(["notes"]);
  });

  it("accepts null notes and bounds them at 2,000 characters", () => {
    expect(createResult({ title: "x", notes: null }).success).toBe(true);
    expect(createResult({ title: "x", notes: "a".repeat(2000) }).success).toBe(
      true,
    );
    expect(issueFields({ title: "x", notes: "a".repeat(2001) })).toEqual([
      "notes",
    ]);
  });

  it("accepts the four statuses and rejects anything else", () => {
    for (const status of ["inbox", "todo", "in_progress", "done"]) {
      expect(createResult({ title: "x", status }).success).toBe(true);
    }

    expect(issueFields({ title: "x", status: "archived" })).toEqual(["status"]);
    expect(issueFields({ title: "x", status: "blocked" })).toEqual(["status"]);
  });

  it("accepts the four priorities and rejects anything else", () => {
    for (const priority of ["low", "normal", "high", "urgent"]) {
      expect(createResult({ title: "x", priority }).success).toBe(true);
    }

    expect(issueFields({ title: "x", priority: "critical" })).toEqual([
      "priority",
    ]);
  });

  it("keeps calendar dates as YYYY-MM-DD and rejects impossible days", () => {
    const result = createResult({ title: "x", dueDate: "2026-11-30" });

    expect(result.data?.dueDate).toBe("2026-11-30");
    expect(createResult({ title: "x", dueDate: "2028-02-29" }).success).toBe(
      true,
    );
    expect(issueFields({ title: "x", dueDate: "2026-02-30" })).toEqual([
      "dueDate",
    ]);
    expect(issueFields({ title: "x", dueDate: "30-11-2026" })).toEqual([
      "dueDate",
    ]);
  });

  it("bounds estimated minutes", () => {
    expect(createResult({ title: "x", estimatedMinutes: 1 }).success).toBe(
      true,
    );
    expect(createResult({ title: "x", estimatedMinutes: 1440 }).success).toBe(
      true,
    );
    expect(issueFields({ title: "x", estimatedMinutes: 0 })).toEqual([
      "estimatedMinutes",
    ]);
    expect(issueFields({ title: "x", estimatedMinutes: 1441 })).toEqual([
      "estimatedMinutes",
    ]);
    expect(issueFields({ title: "x", estimatedMinutes: 12.5 })).toEqual([
      "estimatedMinutes",
    ]);
  });

  it("never accepts a client-supplied completion or archive timestamp", () => {
    const result = createResult({
      title: "x",
      completedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: "2026-01-01T00:00:00.000Z",
      userId: "user_someone_else",
    });

    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty("completedAt");
    expect(result.data).not.toHaveProperty("archivedAt");
    expect(result.data).not.toHaveProperty("userId");
  });
});

describe("scheduled time format", () => {
  const accepted = ["00:00", "09:05", "12:30", "23:59"];

  it.each(accepted)("accepts %s", (value) => {
    expect(
      createResult({
        title: "x",
        scheduledDate: "2026-11-30",
        scheduledTime: value,
      }).success,
    ).toBe(true);
  });

  const rejected = ["9:05", "24:00", "12:60", "12:00:00", "09:05 ", "", "0905"];

  it.each(rejected)("rejects %s", (value) => {
    expect(
      issueFields({
        title: "x",
        scheduledDate: "2026-11-30",
        scheduledTime: value,
      }),
    ).toEqual(["scheduledTime"]);
  });

  it("requires a scheduled date when a time is present", () => {
    expect(
      taskInvariantIssues({
        scheduledDate: null,
        scheduledTime: "09:05",
        semesterId: null,
        subjectId: null,
      }),
    ).toEqual([
      {
        path: "scheduledTime",
        message: "A scheduled time needs a scheduled date.",
      },
    ]);
    expect(issueFields({ title: "x", scheduledTime: "09:05" })).toEqual([
      "scheduledTime",
    ]);
  });

  it("allows a scheduled date without a time", () => {
    expect(
      createResult({ title: "x", scheduledDate: "2026-11-30" }).success,
    ).toBe(true);
  });
});

describe("academic links", () => {
  it("requires a semester when a subject is set", () => {
    const subjectId = "11111111-1111-4111-8111-111111111111";

    expect(
      taskInvariantIssues({
        scheduledDate: null,
        scheduledTime: null,
        semesterId: null,
        subjectId,
      }),
    ).toEqual([
      {
        path: "subjectId",
        message: "A task filed under a subject also needs its semester.",
      },
    ]);
    expect(issueFields({ title: "x", subjectId })).toEqual(["subjectId"]);
  });

  it("accepts a semester with or without a subject", () => {
    const semesterId = "22222222-2222-4222-8222-222222222222";
    const subjectId = "11111111-1111-4111-8111-111111111111";

    expect(createResult({ title: "x", semesterId }).success).toBe(true);
    expect(createResult({ title: "x", semesterId, subjectId }).success).toBe(
      true,
    );
  });

  it("rejects a malformed identifier before SQL", () => {
    expect(issueFields({ title: "x", semesterId: "not-a-uuid" })).toEqual([
      "semesterId",
    ]);
  });
});

describe("taskPatchSchema", () => {
  it("accepts an empty patch", () => {
    expect(patchResult({})).toEqual({ success: true, data: {} });
  });

  it("keeps absent fields absent rather than applying defaults", () => {
    const result = patchResult({ title: "Renamed" });

    expect(result.data).toEqual({ title: "Renamed" });
  });

  it("allows null to clear an optional field", () => {
    expect(patchResult({ notes: null }).data).toEqual({ notes: null });
    expect(patchResult({ dueDate: null }).data).toEqual({ dueDate: null });
    expect(patchResult({ estimatedMinutes: null }).data).toEqual({
      estimatedMinutes: null,
    });
  });

  it("rejects null for a required field", () => {
    expect(patchResult({ title: null }).success).toBe(false);
  });

  it("rejects blank notes in a patch too", () => {
    expect(patchResult({ notes: "   " }).success).toBe(false);
  });
});

describe("mergeTaskFields", () => {
  it("keeps stored values for absent patch keys", () => {
    expect(mergeTaskFields(FULL_FIELDS, { title: "Renamed" })).toEqual({
      ...FULL_FIELDS,
      title: "Renamed",
    });
  });

  it("clears a field set to null", () => {
    const merged = mergeTaskFields(FULL_FIELDS, {
      notes: null,
      dueDate: null,
      scheduledTime: null,
    });

    expect(merged.notes).toBeNull();
    expect(merged.dueDate).toBeNull();
    expect(merged.scheduledTime).toBeNull();
  });

  it("leaves a rule violation to the merged-record check", () => {
    const merged = mergeTaskFields(FULL_FIELDS, { scheduledDate: null });

    expect(merged.scheduledTime).toBe("09:05");
    expect(taskInvariantIssues(merged).map((issue) => issue.path)).toEqual([
      "scheduledTime",
    ]);
  });

  it("applies the subject rule only after the merge", () => {
    const withLinks = {
      ...FULL_FIELDS,
      semesterId: "22222222-2222-4222-8222-222222222222",
      subjectId: "11111111-1111-4111-8111-111111111111",
    };

    expect(taskInvariantIssues(withLinks)).toEqual([]);

    const merged = mergeTaskFields(withLinks, { semesterId: null });

    expect(merged.subjectId).not.toBeNull();
    expect(taskInvariantIssues(merged).map((issue) => issue.path)).toEqual([
      "subjectId",
    ]);
  });
});

describe("resolveCompletedAt", () => {
  const created = new Date("2026-11-28T10:00:00.000Z");
  const later = new Date("2026-11-29T10:00:00.000Z");

  it("sets the timestamp when a task is created as done", () => {
    expect(
      resolveCompletedAt(
        { status: "inbox", completedAt: null },
        "done",
        created,
      ),
    ).toBe(created);
  });

  it("sets the timestamp when a task transitions into done", () => {
    for (const status of ["inbox", "todo", "in_progress"] as const) {
      expect(
        resolveCompletedAt({ status, completedAt: null }, "done", later),
      ).toBe(later);
    }
  });

  it("preserves an existing timestamp when an already-done task is saved", () => {
    expect(
      resolveCompletedAt(
        { status: "done", completedAt: created },
        "done",
        later,
      ),
    ).toBe(created);
  });

  it("clears the timestamp when a task leaves done", () => {
    for (const status of ["inbox", "todo", "in_progress"] as const) {
      expect(
        resolveCompletedAt(
          { status: "done", completedAt: created },
          status,
          later,
        ),
      ).toBeNull();
    }
  });

  it("leaves a non-done task without a timestamp", () => {
    expect(
      resolveCompletedAt(
        { status: "todo", completedAt: null },
        "in_progress",
        later,
      ),
    ).toBeNull();
  });
});

describe("normalizeScheduledTime", () => {
  it("drops the seconds PostgreSQL returns", () => {
    expect(normalizeScheduledTime("09:05:00")).toBe("09:05");
    expect(normalizeScheduledTime("23:59:00")).toBe("23:59");
  });

  it("accepts a value that is already HH:MM", () => {
    expect(normalizeScheduledTime("09:05")).toBe("09:05");
    expect(normalizeScheduledTime("00:00")).toBe("00:00");
  });

  it("refuses a value it cannot express as HH:MM", () => {
    expect(() => normalizeScheduledTime("9:05:00")).toThrow(/valid time/);
    expect(() => normalizeScheduledTime("nonsense")).toThrow(/valid time/);
  });

  it("rejects malformed trailing content", () => {
    expect(() => normalizeScheduledTime("09:05garbage")).toThrow(/valid time/);
  });
});
