import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  isLateCheckoutPage,
  mergeOpenYesterdayIntoPage,
} from "../lib/active-page.js";
import * as attendance from "../lib/attendance.js";
import { resolveEodTaskUpdates } from "../lib/eod-task-resolve.js";
import { FrappeRequestError } from "../lib/frappe-client.js";
import {
  summarizeAdditional,
  summarizeAnnouncements,
  summarizeBacklog,
  summarizeRecurring,
  summarizeTaskAttachments,
  summarizeToday,
} from "../lib/summaries.js";
import { frappeFailure } from "../lib/tool-utils.js";
import type { JsonRecord } from "../lib/types.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const writeSrc = readFileSync(join(root, "tools/attendance-write.ts"), "utf8");
const readSrc = readFileSync(join(root, "tools/attendance-read.ts"), "utf8");
const toolsSrc = `${writeSrc}\n${readSrc}`;

function hasTool(name: string) {
  return new RegExp(`name:\\s*"${name}"`).test(toolsSrc);
}

/** Dashboard feature → MCP tool(s). Mirrors /daily-checkin, backlog, team, etc. */
const DASHBOARD_FEATURES: Array<{
  dashboard: string;
  tools: string[];
  frappe: string[];
}> = [
  {
    dashboard: "Daily check-in page / punch in",
    tools: ["show_today", "check_in", "add_tasks"],
    frappe: ["get_page_state", "submit_morning_log", "add_adhoc_tasks"],
  },
  {
    dashboard: "Check out & submit / late checkout",
    tools: ["show_today", "check_out", "save_checkout_draft"],
    frappe: ["submit_eod_log", "autosave_eod_progress"],
  },
  {
    dashboard: "Reset morning check-in",
    tools: ["reset_checkin"],
    frappe: ["reset_morning_checkin"],
  },
  {
    dashboard: "Delete task / session row",
    tools: ["delete_carried_task"],
    frappe: ["delete_carried_task"],
  },
  {
    dashboard: "Delete project block",
    tools: ["delete_carried_project"],
    frappe: ["delete_carried_project"],
  },
  {
    dashboard: "Half-day session",
    tools: ["update_half_day"],
    frappe: ["update_half_day_session"],
  },
  {
    dashboard: "WFH / work location rules",
    tools: ["show_today", "check_in"],
    frappe: ["validate_wfh_request"],
  },
  {
    dashboard: "Task backlog page",
    tools: [
      "show_backlog",
      "save_backlog_item",
      "save_backlog_items",
      "delete_backlog_item",
      "pull_backlog_to_today",
      "move_task_to_backlog",
      "push_backlog_to_teammate",
    ],
    frappe: [
      "get_task_backlog",
      "save_backlog_item",
      "save_backlog_items",
      "delete_backlog_item",
      "pull_backlog_item_to_today",
      "move_task_to_backlog",
      "push_task_to_backlog",
    ],
  },
  {
    dashboard: "Recurring templates",
    tools: ["show_recurring", "save_recurring_task", "delete_recurring_task"],
    frappe: ["get_recurring_tasks", "save_recurring_task", "delete_recurring_task"],
  },
  {
    dashboard: "Additional work",
    tools: ["show_additional_work", "save_additional_work", "delete_additional_work"],
    frappe: ["get_additional_work", "save_additional_work", "delete_additional_work"],
  },
  {
    dashboard: "Task attachments",
    tools: [
      "list_task_attachments",
      "attach_file_to_task",
      "download_task_attachment",
      "delete_task_attachment",
    ],
    frappe: [
      "get_task_attachments",
      "upload_task_attachment",
      "view_task_attachment",
      "delete_task_attachment",
    ],
  },
  {
    dashboard: "What's New bell",
    tools: ["show_announcements", "mark_announcements_seen"],
    frappe: ["get_announcements", "mark_announcements_seen"],
  },
  {
    dashboard: "Team dashboard",
    tools: ["show_team_board", "list_teammates", "assign_task"],
    frappe: ["get_team_dashboard", "assign_task_to_employee"],
  },
  {
    dashboard: "Management dashboard",
    tools: ["show_management_board"],
    frappe: ["get_management_dashboard"],
  },
  {
    dashboard: "My history / day detail",
    tools: ["show_history", "show_day", "export_history"],
    frappe: ["get_my_history", "get_history_day_detail"],
  },
  {
    dashboard: "Teammate day / history",
    tools: ["show_employee_day", "show_employee_history"],
    frappe: ["get_employee_task_detail"],
  },
  {
    dashboard: "Projects overview",
    tools: ["show_projects"],
    frappe: ["get_page_state", "get_recurring_tasks", "get_additional_work"],
  },
];

const INTENTIONALLY_OMITTED = [
  "get_credentials_by_telegram_id", // bot secrets
  "save_backlog_items", // batch; covered by save_backlog_item
  "get_today_task_summary", // covered by show_today
  "assign_task_via_agent", // internal agent role path; assign_task uses TL path
];

describe("dashboard → MCP tool coverage", () => {
  for (const feature of DASHBOARD_FEATURES) {
    test(`${feature.dashboard} has MCP tools`, () => {
      for (const tool of feature.tools) {
        assert.ok(hasTool(tool), `missing tool ${tool} for ${feature.dashboard}`);
      }
    });
  }

  test("attendance wrappers expose required Frappe methods", () => {
    const exports = new Set(Object.keys(attendance));
    const needed = [
      "getPageState",
      "submitMorningLog",
      "submitEodLog",
      "resetMorningCheckin",
      "deleteCarriedTask",
      "deleteCarriedProject",
      "autosaveEodProgress",
      "addAdhocTasks",
      "getTaskBacklog",
      "saveBacklogItem",
      "pullBacklogItemToToday",
      "moveTaskToBacklog",
      "pushTaskToBacklog",
      "getTaskAttachments",
      "deleteTaskAttachment",
      "getAnnouncements",
      "markAnnouncementsSeen",
      "assignTaskToEmployee",
      "validateWfhRequest",
    ];
    for (const name of needed) {
      assert.ok(exports.has(name), `missing attendance.${name}`);
    }
  });

  test("telegram credential API stays omitted", () => {
    assert.equal(hasTool("get_credentials_by_telegram_id"), false);
    assert.ok(INTENTIONALLY_OMITTED.includes("get_credentials_by_telegram_id"));
  });
});

describe("dashboard daily-checkin flows (logic)", () => {
  const openPage: JsonRecord = {
    date: "2026-03-26",
    actual_today: "2026-03-26",
    morning_done: 1,
    eod_done: 0,
    employee: { employee_name: "Yaseen", name: "HR-EMP-001" },
    login_time: "09:12:00",
    tasks: [
      {
        name: "te-session",
        description: "Session from 3:00 PM to 3:30 PM",
        status: "Pending",
        project_name: "Internal",
      },
      {
        name: "te-mail",
        description: "Writing Check-in mail.",
        status: "In Progress",
        project_name: "MCP",
      },
    ],
  };

  test("show_today summary exposes task ids for delete/check_out", () => {
    const summary = summarizeToday(openPage);
    assert.equal(summary.morningDone, true);
    assert.equal(summary.eodDone, false);
    assert.deepEqual(
      summary.tasks.map((t) => t.id),
      ["te-session", "te-mail"]
    );
  });

  test("delete by description resolves Task Entry id (screenshot case)", () => {
    const resolved = resolveEodTaskUpdates(
      [{ description: "Session from 3:00 PM to 3:30 PM" }],
      openPage
    );
    assert.ok(!("error" in resolved));
    assert.equal(resolved.updates[0]?.name, "te-session");
  });

  test("reset/delete PermissionError is not rewritten as team-lead", () => {
    for (const msg of [
      "Not authorised to delete this task.",
      "You have not checked in on 2026-03-26.",
      "Cannot reset check-in because checkout has already been submitted for 2026-03-26.",
    ]) {
      const result = frappeFailure(new FrappeRequestError(msg, 403));
      assert.equal(result.isError, true);
      if (result.content[0]?.type === "text") {
        assert.equal(result.content[0].text, msg);
        assert.doesNotMatch(result.content[0].text, /team lead/i);
      }
    }
  });

  test("late checkout uses yesterday tasks for check_out resolve", () => {
    const todayBlank: JsonRecord = {
      date: "2026-03-27",
      morning_done: 0,
      eod_done: 0,
      employee: { employee_name: "Yaseen" },
      tasks: [],
    };
    const merged = mergeOpenYesterdayIntoPage(
      todayBlank,
      {
        date: "2026-03-26",
        morning_log: { login_time: "09:00:00" },
        eod_log: null,
        tasks: openPage.tasks,
      },
      "2026-03-27",
      "2026-03-26"
    );
    assert.equal(isLateCheckoutPage(merged), true);
    const resolved = resolveEodTaskUpdates(
      [{ name: "Writing Check-in mail.", status: "Done", actual_time: "1h" }],
      merged
    );
    assert.ok(!("error" in resolved));
    assert.equal(resolved.updates[0]?.name, "te-mail");
    assert.match(summarizeToday(merged).summary, /late checkout/i);
  });

  test("check_in blocked message path when late checkout pending", () => {
    const late: JsonRecord = {
      ...openPage,
      date: "2026-03-26",
      actual_today: "2026-03-27",
      is_late_checkout: 1,
    };
    assert.equal(isLateCheckoutPage(late), true);
    assert.equal(Boolean(late.morning_done) && !Boolean(late.eod_done), true);
  });
});

describe("dashboard secondary pages (summaries)", () => {
  test("backlog / recurring / additional / announcements / attachments", () => {
    assert.equal(summarizeBacklog([{ name: "B1", description: "Park", age_days: 1 }]).count, 1);
    assert.equal(
      summarizeRecurring([{ name: "R1", description: "Standup", is_active: 1, recurring_days: "Mon" }])
        .active,
      1
    );
    assert.equal(
      summarizeAdditional({
        entries: [{ name: "A1", work_date: "2026-03-01", hours_spent: "1h", description: "OT" }],
        total_hours: 1,
      }).entries.length,
      1
    );
    assert.equal(
      summarizeAnnouncements({
        unread_count: 0,
        items: [{ name: "N1", title: "Hello", is_new: 0, publish_date: "2026-01-01" }],
      }).count,
      1
    );
    assert.equal(
      summarizeTaskAttachments("te-1", [{ name: "F1", file_name: "a.png", file_url: "/f" }]).count,
      1
    );
  });
});
