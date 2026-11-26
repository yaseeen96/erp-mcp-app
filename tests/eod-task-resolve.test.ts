import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  pageTasksFromState,
  resolveEodTaskUpdates,
} from "../lib/eod-task-resolve.js";
import { summarizeToday, todayTasksFromPage } from "../lib/summaries.js";
import type { JsonRecord } from "../lib/types.js";

const page: JsonRecord = {
  date: "2026-03-26",
  morning_done: 1,
  eod_done: 0,
  login_time: "09:12:00",
  employee: { employee_name: "Yaseen", name: "HR-EMP-001" },
  tasks: [
    {
      name: "te-aaa111",
      description: "Writing Check-in mail.",
      status: "Pending",
      project_name: "Internal",
      actual_time: "",
      is_carried: 0,
    },
    {
      name: "te-bbb222",
      description: "Review PR for attendance MCP",
      status: "In Progress",
      project_name: "MCP",
      actual_time: "01:00:00",
      is_carried: 0,
    },
    {
      name: "te-ccc333",
      description: "Standup notes",
      status: "Done",
      project_name: "Internal",
      actual_time: "00:15:00",
      is_carried: 1,
    },
  ],
};

describe("todayTasksFromPage / pageTasksFromState", () => {
  test("exposes Task Entry child-row ids from page.tasks[].name", () => {
    const tasks = todayTasksFromPage(page);
    assert.deepEqual(
      tasks.map((t) => t.id),
      ["te-aaa111", "te-bbb222", "te-ccc333"]
    );
    assert.equal(tasks[0]?.description, "Writing Check-in mail.");
    assert.deepEqual(
      pageTasksFromState(page).map((t) => t.id),
      ["te-aaa111", "te-bbb222", "te-ccc333"]
    );
  });

  test("skips rows without a Task Entry name", () => {
    const tasks = todayTasksFromPage({
      tasks: [{ description: "orphan", status: "Pending" }, null, "x"],
    });
    assert.equal(tasks.length, 0);
  });

  test("summarizeToday includes tasks[].id for check_out", () => {
    const summary = summarizeToday(page);
    assert.equal(summary.tasks.length, 3);
    assert.equal(summary.tasks[0]?.id, "te-aaa111");
    assert.match(summary.summary, /id te-aaa111/);
  });
});

describe("resolveEodTaskUpdates", () => {
  test("resolves by Task Entry id", () => {
    const result = resolveEodTaskUpdates(
      [{ name: "te-bbb222", status: "Done", actual_time: "02:00:00" }],
      page
    );
    assert.ok(!("error" in result));
    assert.equal(result.updates[0]?.name, "te-bbb222");
    assert.equal(result.updates[0]?.status, "Done");
    assert.equal(result.updates[0]?.actual_time, "02:00:00");
  });

  test("resolves by description when name is omitted (screenshot failure case)", () => {
    const result = resolveEodTaskUpdates(
      [
        {
          description: "Writing Check-in mail.",
          status: "Done",
          actual_time: "00:30:00",
        },
      ],
      page
    );
    assert.ok(!("error" in result));
    assert.equal(result.updates[0]?.name, "te-aaa111");
    assert.equal(result.updates[0]?.description, "Writing Check-in mail.");
  });

  test("recovers when model puts description in name", () => {
    const result = resolveEodTaskUpdates(
      [{ name: "Writing Check-in mail.", status: "Done" }],
      page
    );
    assert.ok(!("error" in result));
    assert.equal(result.updates[0]?.name, "te-aaa111");
  });

  test("matches description case-insensitively and trims punctuation", () => {
    const result = resolveEodTaskUpdates(
      [{ description: '  writing check-in mail  ', status: "Done" }],
      page
    );
    assert.ok(!("error" in result));
    assert.equal(result.updates[0]?.name, "te-aaa111");
  });

  test("matches unique partial description", () => {
    const result = resolveEodTaskUpdates(
      [{ description: "Review PR", status: "Done" }],
      page
    );
    assert.ok(!("error" in result));
    assert.equal(result.updates[0]?.name, "te-bbb222");
  });

  test("errors when page has no tasks", () => {
    const result = resolveEodTaskUpdates([{ description: "anything" }], {
      tasks: [],
    });
    assert.ok("error" in result);
    assert.match(result.error, /No tasks on today's work log/);
  });

  test("errors when description does not match", () => {
    const result = resolveEodTaskUpdates(
      [{ description: "Ship to production tomorrow" }],
      page
    );
    assert.ok("error" in result);
    assert.match(result.error, /Could not match/);
    assert.match(result.error, /te-aaa111/);
  });

  test("errors on ambiguous duplicate descriptions", () => {
    const dupPage: JsonRecord = {
      tasks: [
        { name: "te-1", description: "Same task text", status: "Pending" },
        { name: "te-2", description: "Same task text", status: "Pending" },
      ],
    };
    const result = resolveEodTaskUpdates(
      [{ description: "Same task text", status: "Done" }],
      dupPage
    );
    assert.ok("error" in result);
    assert.match(result.error, /Could not match/);
  });

  test("resolves multiple updates in one check_out", () => {
    const result = resolveEodTaskUpdates(
      [
        { name: "te-aaa111", status: "Done", actual_time: "00:20:00" },
        { description: "Standup notes", status: "Done" },
        { name: "Review PR for attendance MCP", status: "Done", actual_time: "01:30:00" },
      ],
      page
    );
    assert.ok(!("error" in result));
    assert.deepEqual(
      result.updates.map((u) => u.name),
      ["te-aaa111", "te-ccc333", "te-bbb222"]
    );
  });
});
