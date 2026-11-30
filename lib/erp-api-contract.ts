/**
 * Contract between st_attendance_tracker whitelist APIs and this MCP.
 * Keep in sync with references/st_attendance_tracker .../api.py + announcements.py.
 *
 * kind:
 * - read  — safe to GET
 * - write — must POST (portal frappe.call always POSTs)
 * - omit  — intentionally not exposed (bot secrets / internal agent)
 */

export type ErpApiKind = "read" | "write" | "omit";

export type ErpApiEntry = {
  method: string;
  kind: ErpApiKind;
  /** MCP tool name(s), or note if internal/covered */
  mcp: string;
  /** Declared @frappe.whitelist(methods=[...]) when restricted */
  http?: "POST";
};

export const ERP_API_CONTRACT: ErpApiEntry[] = [
  // Daily check-in
  { method: "st_attendance_tracker.api.get_page_state", kind: "read", mcp: "show_today" },
  { method: "st_attendance_tracker.api.validate_wfh_request", kind: "read", mcp: "show_today/check_in (internal)" },
  { method: "st_attendance_tracker.api.submit_morning_log", kind: "write", mcp: "check_in" },
  { method: "st_attendance_tracker.api.submit_eod_log", kind: "write", mcp: "check_out" },
  { method: "st_attendance_tracker.api.autosave_eod_progress", kind: "write", mcp: "save_checkout_draft" },
  { method: "st_attendance_tracker.api.add_adhoc_tasks", kind: "write", mcp: "add_tasks (when checked in)" },
  { method: "st_attendance_tracker.api.reset_morning_checkin", kind: "write", mcp: "reset_checkin" },
  { method: "st_attendance_tracker.api.update_half_day_session", kind: "write", mcp: "update_half_day" },
  { method: "st_attendance_tracker.api.delete_carried_task", kind: "write", mcp: "delete_carried_task" },
  { method: "st_attendance_tracker.api.delete_carried_project", kind: "write", mcp: "delete_carried_project" },
  { method: "st_attendance_tracker.api.get_today_task_summary", kind: "read", mcp: "show_today (covered)" },

  // Backlog
  { method: "st_attendance_tracker.api.get_task_backlog", kind: "read", mcp: "show_backlog" },
  { method: "st_attendance_tracker.api.save_backlog_item", kind: "write", mcp: "save_backlog_item" },
  { method: "st_attendance_tracker.api.save_backlog_items", kind: "write", mcp: "save_backlog_items" },
  { method: "st_attendance_tracker.api.delete_backlog_item", kind: "write", mcp: "delete_backlog_item" },
  { method: "st_attendance_tracker.api.pull_backlog_item_to_today", kind: "write", mcp: "pull_backlog_to_today" },
  { method: "st_attendance_tracker.api.move_task_to_backlog", kind: "write", mcp: "move_task_to_backlog" },
  { method: "st_attendance_tracker.api.push_task_to_backlog", kind: "write", mcp: "push_backlog_to_teammate" },

  // Recurring / additional
  { method: "st_attendance_tracker.api.get_recurring_tasks", kind: "read", mcp: "show_recurring" },
  { method: "st_attendance_tracker.api.save_recurring_task", kind: "write", mcp: "save_recurring_task" },
  { method: "st_attendance_tracker.api.delete_recurring_task", kind: "write", mcp: "delete_recurring_task" },
  { method: "st_attendance_tracker.api.get_additional_work", kind: "read", mcp: "show_additional_work" },
  { method: "st_attendance_tracker.api.save_additional_work", kind: "write", mcp: "save_additional_work" },
  { method: "st_attendance_tracker.api.delete_additional_work", kind: "write", mcp: "delete_additional_work" },

  // Attachments
  { method: "st_attendance_tracker.api.get_task_attachments", kind: "read", mcp: "list_task_attachments" },
  {
    method: "st_attendance_tracker.api.upload_task_attachment",
    kind: "write",
    mcp: "attach_file_to_task",
    http: "POST",
  },
  { method: "st_attendance_tracker.api.view_task_attachment", kind: "read", mcp: "download_task_attachment" },
  {
    method: "st_attendance_tracker.api.delete_task_attachment",
    kind: "write",
    mcp: "delete_task_attachment",
    http: "POST",
  },

  // Team / HR / history
  { method: "st_attendance_tracker.api.get_team_dashboard", kind: "read", mcp: "show_team_board" },
  { method: "st_attendance_tracker.api.get_management_dashboard", kind: "read", mcp: "show_management_board" },
  { method: "st_attendance_tracker.api.get_employee_task_detail", kind: "read", mcp: "show_employee_day" },
  { method: "st_attendance_tracker.api.get_my_history", kind: "read", mcp: "show_history" },
  { method: "st_attendance_tracker.api.get_history_day_detail", kind: "read", mcp: "show_day" },
  { method: "st_attendance_tracker.api.assign_task_to_employee", kind: "write", mcp: "assign_task" },
  {
    method: "st_attendance_tracker.api.assign_task_via_agent",
    kind: "omit",
    mcp: "omit (service agent; use assign_task)",
  },
  {
    method: "st_attendance_tracker.api.get_credentials_by_telegram_id",
    kind: "omit",
    mcp: "omit (returns API secrets)",
  },

  // Announcements
  {
    method: "st_attendance_tracker.announcements.get_announcements",
    kind: "read",
    mcp: "show_announcements",
  },
  {
    method: "st_attendance_tracker.announcements.mark_announcements_seen",
    kind: "write",
    mcp: "mark_announcements_seen",
  },
];

export function isWriteMethod(method: string): boolean {
  const entry = ERP_API_CONTRACT.find((row) => row.method === method);
  return entry?.kind === "write" || entry?.http === "POST";
}

export function writeMethods(): string[] {
  return ERP_API_CONTRACT.filter((row) => row.kind === "write").map((row) => row.method);
}

export function integratedMethods(): string[] {
  return ERP_API_CONTRACT.filter((row) => row.kind !== "omit").map((row) => row.method);
}
