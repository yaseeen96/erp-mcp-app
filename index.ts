import { MCPServer } from "mcp-use";
import { mountFrappeClientRegistration } from "./lib/dcr.js";
import { mountExportDownloads } from "./lib/export-store.js";
import { mountLandingIconRewrite } from "./lib/landing-brand.js";
import { env } from "./lib/env.js";
import { createFrappeOAuthProvider } from "./lib/frappe-oauth.js";
import { mountAuthorizeProxy } from "./lib/oauth-authorize.js";
import type { FrappeUser } from "./lib/types.js";
import { registerAttendanceResources } from "./lib/resources.js";
import { registerPlanProjectPrompt } from "./prompts/plan-project.js";
import { registerAttendanceReadTools } from "./tools/attendance-read.js";
import { registerAttendanceWriteTools } from "./tools/attendance-write.js";

const config = {
  name: "erp-mcp-app",
  title: "ST Attendance",
  version: "1.7.0",
  description: "Per-user ERPNext attendance MCP App for ST Attendance Tracker",
  instructions: `# ST Attendance

CRITICAL: Dates are Asia/Kolkata. Weeks are Monday–Sunday. Pass when= their date words unchanged (today, yesterday, this week, last week, this month, August, 1 September, 18/08/2026). MUST NOT convert dates or invent weekdays — trust weekday fields on the result.

CRITICAL: Result content is the spoken script. Read it aloud. MUST NOT invent names, weekdays, or hours.

CRITICAL: Default is voice-safe text. MUST NOT open a dashboard unless they asked to see the view, charts, or dashboard. Then call the matching view_* tool. MUST NOT invent a Visualizer card.

## Tools

| They said | Call |
| --- | --- |
| who is on my team / names | list_teammates once; speak every name. Also resource://teammates |
| how is my team doing | show_team_board (text). view_team_board only if they asked to see the dashboard |
| what did X work on / X this week | show_employee_day or show_employee_history once with when= |
| show me the dashboard / charts / view | the matching view_* tool only |
| check in / punch in | check_in (only if show_today is not late-checkout) |
| check out / finish day / forgot yesterday | show_today then check_out (use tasks[].id or description; honor isLateCheckout) |
| assign / give a task to a teammate | assign_task |
| plan / add tasks, no punch | add_tasks (persists mid-day if already checked in) |
| save checkout progress without finishing | save_checkout_draft |
| backlog / park for later | show_backlog; save_backlog_item; pull_backlog_to_today; move_task_to_backlog |
| push future work to teammate backlog | push_backlog_to_teammate |
| task attachments | list_task_attachments; attach_file_to_task; download_task_attachment |
| what's new / announcements | show_announcements then mark_announcements_seen |
| export / PDF / Excel (me or a teammate) | export_history once with when=, format=, and employeeName if they named someone |
| today / am I in | show_today |
| my day / week / month | show_history once with when= |
| HR company board | show_management_board |
| recurring | show_recurring |
| extra hours | show_additional_work |
| projects | show_projects or resource://projects |

## Usage Requirements
- Precise ask → one tool. Vague ask → one short question.
- Two tools only if they asked for two outcomes.
- MUST NOT invent a Team-Leader permission error — call the teammate tool.
- MUST NOT use show_team_board for one named person.
- MUST NOT loop show_day or show_employee_day.
- Voice and spoken facts → show_* / list_teammates / export_history. Visual UI → view_* only when they asked.
- After export_history, MUST paste the download URL from content. Do not say the file cannot be delivered.
- Destructive tools need confirm=true.
- check_out needs Task Entry ids from show_today tasks[].id (or matching description). MUST NOT invent ids.
- If show_today.isLateCheckout, date is the open prior day — check_out that day before check_in today.
- assign_task is for Team Leaders assigning to a direct report. MUST NOT use it for the signed-in user's own tasks.
- After download_task_attachment or export_history, MUST paste the download URL from content.`,
  websiteUrl: env.erpnextUrl,
  favicon: "favicon.jpg",
  icons: [
    {
      src: "favicon.jpg",
      mimeType: "image/jpeg",
      sizes: ["192x192"],
    },
  ],
  publicLandingPage: true,
};

const server = env.oauthEnabled
  ? new MCPServer<FrappeUser>({
      ...config,
      oauth: createFrappeOAuthProvider(),
    })
  : new MCPServer(config);

mountLandingIconRewrite(server);
mountExportDownloads(server);

if (env.oauthEnabled) {
  mountFrappeClientRegistration(server);
  mountAuthorizeProxy(server);
}

export const planProject = registerPlanProjectPrompt(server);
registerAttendanceResources(server);
const readTools = registerAttendanceReadTools(server);
const writeTools = registerAttendanceWriteTools(server);

export const getToday = readTools.getToday;
export const getTeamDashboard = readTools.getTeamBoard;
export const getTeammates = readTools.getTeammates;
export const getManagementDashboard = readTools.getManagementBoard;
export const getEmployeeDay = readTools.getEmployeeDay;
export const getEmployeeHistory = readTools.getEmployeeHistory;
export const getHistory = readTools.getHistory;
export const getHistoryDay = readTools.getHistoryDay;
export const getExport = readTools.getExport;
export const exportHistory = readTools.exportHistory;
export const listProjects = readTools.listProjects;
export const listRecurringTasks = readTools.listRecurring;
export const listAdditionalWork = readTools.listAdditional;
export const showToday = readTools.showToday;
export const showTeamBoard = readTools.showTeamBoard;
export const listTeammates = readTools.listTeammates;
export const showManagementBoard = readTools.showManagementBoard;
export const showHistory = readTools.showHistory;
export const showDay = readTools.showDay;
export const showEmployeeDay = readTools.showEmployeeDay;
export const showEmployeeHistory = readTools.showEmployeeHistory;
export const showRecurring = readTools.showRecurring;
export const showAdditionalWork = readTools.showAdditionalWork;
export const showProjects = readTools.showProjects;
export const viewToday = readTools.viewToday;
export const viewTeamBoard = readTools.viewTeamBoard;
export const viewTeammates = readTools.viewTeammates;
export const viewManagementBoard = readTools.viewManagementBoard;
export const viewHistory = readTools.viewHistory;
export const viewDay = readTools.viewDay;
export const viewEmployeeDay = readTools.viewEmployeeDay;
export const viewEmployeeHistory = readTools.viewEmployeeHistory;
export const viewRecurring = readTools.viewRecurring;
export const viewAdditionalWork = readTools.viewAdditionalWork;
export const viewProjects = readTools.viewProjects;
export const viewExport = readTools.viewExport;

export const checkIn = writeTools.checkIn;
export const checkOut = writeTools.checkOut;
export const resetCheckin = writeTools.resetCheckin;
export const updateHalfDay = writeTools.updateHalfDay;
export const saveRecurringTask = writeTools.saveRecurring;
export const deleteRecurringTask = writeTools.deleteRecurring;
export const saveAdditionalWork = writeTools.saveAdditional;
export const deleteAdditionalWork = writeTools.deleteAdditional;
export const addTasks = writeTools.addTasks;
export const deleteCarriedTask = writeTools.deleteCarried;

export default server;
