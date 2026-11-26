import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  isLateCheckoutPage,
  mergeOpenYesterdayIntoPage,
} from "../lib/active-page.js";
import { resolveEodTaskUpdates } from "../lib/eod-task-resolve.js";
import { summarizeToday } from "../lib/summaries.js";
import type { JsonRecord } from "../lib/types.js";

describe("late checkout page helpers", () => {
  test("isLateCheckoutPage detects flag or date mismatch", () => {
    assert.equal(
      isLateCheckoutPage({ is_late_checkout: 1, date: "2026-03-25", actual_today: "2026-03-26" }),
      true
    );
    assert.equal(
      isLateCheckoutPage({ date: "2026-03-25", actual_today: "2026-03-26" }),
      true
    );
    assert.equal(
      isLateCheckoutPage({ date: "2026-03-26", actual_today: "2026-03-26" }),
      false
    );
  });

  test("mergeOpenYesterdayIntoPage synthesizes active open day", () => {
    const todayPage: JsonRecord = {
      date: "2026-03-26",
      morning_done: 0,
      eod_done: 0,
      employee: { employee_name: "Yaseen", name: "HR-EMP-001" },
      tasks: [],
    };
    const yesterdayDetail: JsonRecord = {
      date: "2026-03-25",
      morning_log: { login_time: "09:15:00", is_late: 0 },
      eod_log: null,
      tasks: [
        {
          name: "te-yest-1",
          description: "Finish MCP late checkout",
          status: "Pending",
          project_name: "MCP",
          actual_time: "",
          is_carried: 0,
        },
      ],
    };

    const merged = mergeOpenYesterdayIntoPage(
      todayPage,
      yesterdayDetail,
      "2026-03-26",
      "2026-03-25"
    );
    assert.equal(merged.is_late_checkout, true);
    assert.equal(merged.date, "2026-03-25");
    assert.equal(merged.actual_today, "2026-03-26");
    assert.equal(merged.morning_done, 1);
    assert.equal(merged.eod_done, 0);
    assert.equal(merged.login_time, "09:15:00");

    const summary = summarizeToday(merged);
    assert.equal(summary.isLateCheckout, true);
    assert.equal(summary.date, "2026-03-25");
    assert.equal(summary.actualToday, "2026-03-26");
    assert.match(summary.summary, /late checkout/i);
    assert.equal(summary.tasks[0]?.id, "te-yest-1");

    const resolved = resolveEodTaskUpdates(
      [{ description: "Finish MCP late checkout", status: "Done", actual_time: "01:00:00" }],
      merged
    );
    assert.ok(!("error" in resolved));
    assert.equal(resolved.updates[0]?.name, "te-yest-1");
  });

  test("mergeOpenYesterdayIntoPage ignores closed yesterday", () => {
    const merged = mergeOpenYesterdayIntoPage(
      { date: "2026-03-26", morning_done: 0, tasks: [] },
      {
        date: "2026-03-25",
        morning_log: { login_time: "09:00:00" },
        eod_log: { logout_time: "18:00:00" },
        tasks: [],
      },
      "2026-03-26",
      "2026-03-25"
    );
    assert.equal(merged.is_late_checkout, false);
    assert.equal(merged.date, "2026-03-26");
  });

  test("summarizeToday honors Frappe is_late_checkout fields", () => {
    const summary = summarizeToday({
      date: "2026-03-25",
      actual_today: "2026-03-26",
      is_late_checkout: 1,
      morning_done: 1,
      eod_done: 0,
      login_time: "9:12 AM",
      employee: { employee_name: "Yaseen" },
      tasks: [
        {
          name: "te-1",
          description: "Open task",
          status: "Pending",
          project_name: "A",
        },
      ],
    });
    assert.equal(summary.isLateCheckout, true);
    assert.match(summary.summary, /before checking in today/i);
  });
});
