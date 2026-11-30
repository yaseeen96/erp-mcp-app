import { callFrappeMethod } from "./frappe-client.js";
import type { AttendanceCtx, JsonRecord } from "./types.js";

const API = "st_attendance_tracker.api";

/** Reads may use GET; writes always POST via erp-api-contract. */
const READ = { preferGet: true } as const;

export type PlannedTaskInput = {
  description: string;
  estimated_time?: string;
  project_name?: string;
};

export type CarriedTaskUpdate = {
  name: string;
  description?: string;
  estimated_time?: string;
  project_name?: string;
};

export type EodTaskUpdate = {
  /** Task Entry child-row name. Resolved from description when omitted. */
  name?: string;
  status?: string;
  actual_time?: string;
  remarks?: string;
  description?: string;
  carry_forward?: boolean;
};

export type AdhocTaskInput = {
  description: string;
  status?: string;
  estimated_time?: string;
  actual_time?: string;
  remarks?: string;
  project_name?: string;
};

export function getPageState(ctx: AttendanceCtx) {
  return callFrappeMethod<JsonRecord>(`${API}.get_page_state`, undefined, ctx, READ);
}

/** Lean today-task preview used by the portal backlog column; show_today is preferred. */
export function getTodayTaskSummary(ctx: AttendanceCtx) {
  return callFrappeMethod<JsonRecord>(`${API}.get_today_task_summary`, undefined, ctx, READ);
}

export function getTeamDashboard(ctx: AttendanceCtx, date?: string) {
  return callFrappeMethod<JsonRecord>(
    `${API}.get_team_dashboard`,
    date ? { date } : undefined,
    ctx,
    READ
  );
}

export function getManagementDashboard(ctx: AttendanceCtx, date?: string) {
  return callFrappeMethod<JsonRecord>(
    `${API}.get_management_dashboard`,
    date ? { date } : undefined,
    ctx,
    READ
  );
}

export function getEmployeeTaskDetail(
  ctx: AttendanceCtx,
  employeeName: string,
  date?: string
) {
  return callFrappeMethod<JsonRecord>(
    `${API}.get_employee_task_detail`,
    { employee_name: employeeName, ...(date ? { date } : {}) },
    ctx,
    READ
  );
}

export function getMyHistory(ctx: AttendanceCtx, page = 0) {
  return callFrappeMethod<JsonRecord>(`${API}.get_my_history`, { page }, ctx, READ);
}

export function getHistoryDayDetail(ctx: AttendanceCtx, date: string) {
  return callFrappeMethod<JsonRecord>(
    `${API}.get_history_day_detail`,
    { date },
    ctx,
    READ
  );
}

export function getRecurringTasks(ctx: AttendanceCtx) {
  return callFrappeMethod<unknown[]>(`${API}.get_recurring_tasks`, undefined, ctx, READ);
}

export function saveRecurringTask(ctx: AttendanceCtx, args: JsonRecord) {
  return callFrappeMethod<JsonRecord>(`${API}.save_recurring_task`, args, ctx);
}

export function deleteRecurringTask(ctx: AttendanceCtx, name: string) {
  return callFrappeMethod<JsonRecord>(`${API}.delete_recurring_task`, { name }, ctx);
}

export function getAdditionalWork(ctx: AttendanceCtx, page = 0) {
  return callFrappeMethod<JsonRecord>(`${API}.get_additional_work`, { page }, ctx, READ);
}

export function saveAdditionalWork(ctx: AttendanceCtx, args: JsonRecord) {
  return callFrappeMethod<JsonRecord>(`${API}.save_additional_work`, args, ctx);
}

export function deleteAdditionalWork(ctx: AttendanceCtx, name: string) {
  return callFrappeMethod<JsonRecord>(`${API}.delete_additional_work`, { name }, ctx);
}

export function submitMorningLog(
  ctx: AttendanceCtx,
  args: {
    new_tasks: PlannedTaskInput[];
    login_time?: string;
    carried_updates?: CarriedTaskUpdate[];
    work_location?: string;
    half_day_session?: string;
  }
) {
  return callFrappeMethod<JsonRecord>(`${API}.submit_morning_log`, {
    new_tasks: args.new_tasks,
    login_time: args.login_time,
    carried_updates: args.carried_updates ?? [],
    work_location: args.work_location,
    half_day_session: args.half_day_session,
  }, ctx);
}

export function submitEodLog(
  ctx: AttendanceCtx,
  args: {
    lunch_from: string;
    lunch_to: string;
    logout_time: string;
    task_updates: EodTaskUpdate[];
    adhoc_tasks: AdhocTaskInput[];
  }
) {
  return callFrappeMethod<JsonRecord>(`${API}.submit_eod_log`, args, ctx);
}

export function resetMorningCheckin(ctx: AttendanceCtx) {
  return callFrappeMethod<JsonRecord>(`${API}.reset_morning_checkin`, {}, ctx);
}

export function updateHalfDaySession(ctx: AttendanceCtx, session: string) {
  return callFrappeMethod<JsonRecord>(`${API}.update_half_day_session`, { session }, ctx);
}

export function deleteCarriedTask(ctx: AttendanceCtx, name: string) {
  return callFrappeMethod<JsonRecord>(`${API}.delete_carried_task`, { name }, ctx);
}

export function deleteCarriedProject(
  ctx: AttendanceCtx,
  projectName: string,
  taskDate: string
) {
  return callFrappeMethod<JsonRecord>(`${API}.delete_carried_project`, {
    project_name: projectName,
    task_date: taskDate,
  }, ctx);
}

export function assignTaskToEmployee(
  ctx: AttendanceCtx,
  args: {
    assignee_employee: string;
    description: string;
    project_name?: string;
    estimated_time?: string;
  }
) {
  return callFrappeMethod<JsonRecord>(`${API}.assign_task_to_employee`, args, ctx);
}

export function validateWfhRequest(ctx: AttendanceCtx) {
  return callFrappeMethod<JsonRecord>(`${API}.validate_wfh_request`, undefined, ctx, READ);
}

export function getTaskBacklog(ctx: AttendanceCtx) {
  return callFrappeMethod<unknown[]>(`${API}.get_task_backlog`, undefined, ctx, READ);
}

export function saveBacklogItem(ctx: AttendanceCtx, args: JsonRecord) {
  return callFrappeMethod<JsonRecord>(`${API}.save_backlog_item`, args, ctx);
}

export function saveBacklogItems(
  ctx: AttendanceCtx,
  items: Array<{
    description: string;
    project_name?: string;
    estimated_time?: string;
    client_id?: string;
  }>
) {
  return callFrappeMethod<JsonRecord>(`${API}.save_backlog_items`, { items }, ctx);
}

export function deleteBacklogItem(ctx: AttendanceCtx, name: string) {
  return callFrappeMethod<JsonRecord>(`${API}.delete_backlog_item`, { name }, ctx);
}

export function pullBacklogItemToToday(ctx: AttendanceCtx, name: string) {
  return callFrappeMethod<JsonRecord>(`${API}.pull_backlog_item_to_today`, { name }, ctx);
}

export function moveTaskToBacklog(ctx: AttendanceCtx, name: string) {
  return callFrappeMethod<JsonRecord>(`${API}.move_task_to_backlog`, { name }, ctx);
}

export function pushTaskToBacklog(
  ctx: AttendanceCtx,
  args: {
    assignee_employee: string;
    description: string;
    project_name?: string;
    estimated_time?: string;
  }
) {
  return callFrappeMethod<JsonRecord>(`${API}.push_task_to_backlog`, args, ctx);
}

export function addAdhocTasks(
  ctx: AttendanceCtx,
  tasks: Array<{
    description: string;
    project_name?: string;
    estimated_time?: string;
    remarks?: string;
    client_id?: string;
  }>
) {
  return callFrappeMethod<JsonRecord>(`${API}.add_adhoc_tasks`, { tasks }, ctx);
}

export function autosaveEodProgress(
  ctx: AttendanceCtx,
  args: {
    task_updates?: EodTaskUpdate[];
    lunch_from?: string;
    lunch_to?: string;
  }
) {
  return callFrappeMethod<JsonRecord>(`${API}.autosave_eod_progress`, {
    task_updates: args.task_updates ?? [],
    lunch_from: args.lunch_from,
    lunch_to: args.lunch_to,
  }, ctx);
}

export function getTaskAttachments(ctx: AttendanceCtx, taskName: string) {
  return callFrappeMethod<unknown[]>(
    `${API}.get_task_attachments`,
    { task_name: taskName },
    ctx,
    READ
  );
}

export function deleteTaskAttachment(
  ctx: AttendanceCtx,
  fileName: string,
  taskName: string
) {
  return callFrappeMethod<JsonRecord>(
    `${API}.delete_task_attachment`,
    { file_name: fileName, task_name: taskName },
    ctx
  );
}

export function getAnnouncements(ctx: AttendanceCtx) {
  return callFrappeMethod<JsonRecord>(
    "st_attendance_tracker.announcements.get_announcements",
    undefined,
    ctx,
    READ
  );
}

export function markAnnouncementsSeen(ctx: AttendanceCtx) {
  return callFrappeMethod<JsonRecord>(
    "st_attendance_tracker.announcements.mark_announcements_seen",
    {},
    ctx
  );
}
