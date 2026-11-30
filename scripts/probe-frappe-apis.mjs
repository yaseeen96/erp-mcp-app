#!/usr/bin/env node
/**
 * Unauthenticated probe of st_attendance_tracker whitelist methods on ERPNEXT_URL.
 * Confirms each method is reachable and whether GET is rejected (POST-only).
 * Does NOT mutate data — Guest should never succeed on employee APIs.
 */
import { readFileSync } from "node:fs";

function loadEnv() {
  const env = {};
  try {
    for (const line of readFileSync(".env", "utf8").split("\n")) {
      if (!line || line.startsWith("#") || !line.includes("=")) continue;
      const i = line.indexOf("=");
      env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  } catch {
    /* ignore */
  }
  return env;
}

const env = loadEnv();
const base = (env.ERPNEXT_URL || "https://st-erpv15.frappe.cloud").replace(/\/+$/, "");

const APIS = [
  // reads
  ["get_page_state", "GET"],
  ["get_recurring_tasks", "GET"],
  ["get_task_backlog", "GET"],
  ["get_additional_work", "GET"],
  ["validate_wfh_request", "GET"],
  ["get_team_dashboard", "GET"],
  ["get_management_dashboard", "GET"],
  ["get_my_history", "GET"],
  ["get_history_day_detail", "GET", { date: "2026-03-01" }],
  ["get_employee_task_detail", "GET", { employee_name: "x" }],
  ["get_task_attachments", "GET", { task_name: "x" }],
  ["get_today_task_summary", "GET"],
  // writes (probe GET first — expect auth or Not permitted)
  ["submit_morning_log", "GET"],
  ["submit_eod_log", "GET"],
  ["autosave_eod_progress", "GET"],
  ["add_adhoc_tasks", "GET"],
  ["reset_morning_checkin", "GET"],
  ["reset_morning_checkin", "POST"],
  ["update_half_day_session", "GET"],
  ["delete_carried_task", "GET"],
  ["delete_carried_project", "GET"],
  ["move_task_to_backlog", "GET"],
  ["save_backlog_item", "GET"],
  ["save_backlog_items", "GET"],
  ["delete_backlog_item", "GET"],
  ["pull_backlog_item_to_today", "GET"],
  ["push_task_to_backlog", "GET"],
  ["save_recurring_task", "GET"],
  ["delete_recurring_task", "GET"],
  ["save_additional_work", "GET"],
  ["delete_additional_work", "GET"],
  ["assign_task_to_employee", "GET"],
  ["assign_task_via_agent", "GET"],
  ["upload_task_attachment", "GET"],
  ["upload_task_attachment", "POST"],
  ["delete_task_attachment", "GET"],
  ["delete_task_attachment", "POST"],
  ["view_task_attachment", "GET"],
];

const ANNOUNCEMENTS = [
  ["st_attendance_tracker.announcements.get_announcements", "GET"],
  ["st_attendance_tracker.announcements.mark_announcements_seen", "GET"],
  ["st_attendance_tracker.announcements.mark_announcements_seen", "POST"],
];

function classify(status, text) {
  const t = text.toLowerCase();
  // Module attribute missing / unknown cmd — not deployed on this ERP.
  if (/has no attribute|failed to get method|no module named/i.test(t)) {
    return "MISSING_ON_SERVER";
  }
  // Exact Frappe handler throw for wrong HTTP method (is_valid_http_method).
  if (/^not permitted\.?$/.test(t.trim()) || /is_valid_http_method/i.test(t)) {
    return "NOT_PERMITTED_HTTP";
  }
  if (status === 404) return "MISSING_ON_SERVER";
  // Guest / no token: method exists, login required.
  if (
    status === 401 ||
    status === 403 ||
    /permissionerror|login|not authenticated|authentication|guest|please log in|login required|not whitelisted|not permitted to access/i.test(
      t
    )
  ) {
    return "EXISTS_AUTH_REQUIRED";
  }
  // Ran far enough to validate args (method exists).
  if (status === 417 || /validationerror|mandatory|cannot be empty|required/i.test(t)) {
    return "EXISTS_VALIDATION";
  }
  if (status >= 200 && status < 300) return "OK_UNEXPECTED";
  return `OTHER_${status}`;
}

async function probe(methodPath, http, args = {}) {
  const full =
    methodPath.includes(".") && methodPath.startsWith("st_attendance")
      ? methodPath
      : `st_attendance_tracker.api.${methodPath}`;
  const url = new URL(`${base}/api/method/${full}`);
  let response;
  if (http === "GET") {
    for (const [k, v] of Object.entries(args)) url.searchParams.set(k, String(v));
    response = await fetch(url, { method: "GET", headers: { Accept: "application/json" } });
  } else {
    const form = new FormData();
    for (const [k, v] of Object.entries(args)) form.append(k, String(v));
    response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: form,
    });
  }
  const text = await response.text();
  let message = text.slice(0, 200);
  try {
    const json = JSON.parse(text);
    message =
      json.message ||
      json.exc_type ||
      (typeof json._server_messages === "string" ? json._server_messages : null) ||
      message;
    if (typeof message !== "string") message = JSON.stringify(message).slice(0, 200);
  } catch {
    /* raw */
  }
  return {
    method: full.replace("st_attendance_tracker.api.", ""),
    http,
    status: response.status,
    class: classify(response.status, `${message}\n${text}`),
    message: String(message).replace(/\s+/g, " ").slice(0, 120),
  };
}

const rows = [];
for (const [method, http, args] of [...APIS, ...ANNOUNCEMENTS]) {
  try {
    rows.push(await probe(method, http, args));
  } catch (error) {
    rows.push({
      method,
      http,
      status: 0,
      class: "NETWORK_ERROR",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

const byClass = {};
for (const row of rows) {
  byClass[row.class] = (byClass[row.class] || 0) + 1;
}

console.log(`ERP: ${base}`);
console.log("Counts:", byClass);
console.log("");
console.log("method\thttp\tstatus\tclass\tmessage");
for (const row of rows) {
  console.log(`${row.method}\t${row.http}\t${row.status}\t${row.class}\t${row.message}`);
}

// Expectations for a healthy site (unauthenticated):
// - Most methods: AUTH_REQUIRED (exists, needs login)
// - methods=["POST"] only: GET → NOT_PERMITTED_HTTP, POST → AUTH_REQUIRED
// - Missing methods: MISSING (bad)
const missing = rows.filter((r) => r.class === "MISSING_ON_SERVER");
const exists = rows.filter((r) =>
  ["EXISTS_AUTH_REQUIRED", "EXISTS_VALIDATION", "NOT_PERMITTED_HTTP", "OK_UNEXPECTED"].includes(
    r.class
  )
);
const uniqueMethods = [...new Set(rows.map((r) => r.method))];
const resetGet = rows.find((r) => r.method === "reset_morning_checkin" && r.http === "GET");
const resetPost = rows.find((r) => r.method === "reset_morning_checkin" && r.http === "POST");
const uploadGet = rows.find((r) => r.method === "upload_task_attachment" && r.http === "GET");

console.log("\n--- verdict ---");
console.log(
  `Reachable methods: ${exists.length}/${rows.length} probes; unique APIs: ${uniqueMethods.length}`
);
if (missing.length) {
  console.log(
    "GAP: missing on live ERP (deploy st_attendance_tracker develop):",
    [...new Set(missing.map((m) => m.method))].join(", ")
  );
  process.exitCode = 1;
} else {
  console.log("OK: every probed API exists on live ERP (auth/validation blocked as Guest).");
}
if (resetGet) {
  console.log(
    `reset_morning_checkin GET → ${resetGet.class} / ${resetGet.message}`
  );
}
if (resetPost) {
  console.log(
    `reset_morning_checkin POST → ${resetPost.class} / ${resetPost.message}`
  );
}
if (uploadGet) {
  console.log(`upload_task_attachment GET → ${uploadGet.class}`);
}
console.log(
  "Authenticated success (check_in, reset, etc.) needs ERPNEXT_API_KEY+SECRET or a user OAuth access_token in .env."
);
