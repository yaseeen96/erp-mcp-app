import type { MCPServer } from "mcp-use";
import { z } from "zod";
import { getActivePageState, isLateCheckoutPage } from "../lib/active-page.js";
import * as attendance from "../lib/attendance.js";
import { resolveEmployee } from "../lib/employee-range.js";
import { resolveEodTaskUpdates } from "../lib/eod-task-resolve.js";
import { asArray, asRecord, stringValue } from "../lib/summaries.js";
import {
  downloadTaskAttachmentFile,
  uploadTaskAttachmentFile,
} from "../lib/frappe-upload.js";
import { storeExportFile } from "../lib/export-store.js";
import { fail, ok } from "../lib/result.js";
import {
  addDrafts,
  attendanceDate,
  listDrafts,
  mergePlannedTasks,
  plannedSnapshot,
  projectNamesFromDrafts,
  takeDrafts,
} from "../lib/task-drafts.js";
import { usage } from "../lib/tool-docs.js";
import { frappeFailure } from "../lib/tool-utils.js";
import type { AttendanceCtx, FrappeUser } from "../lib/types.js";

const plannedTask = z.object({
  description: z.string().describe("Task description"),
  estimated_time: z.string().optional().describe("Estimate such as 2h 30m"),
  project_name: z.string().optional().describe("Optional project name"),
});

const projectGroup = z.object({
  name: z.string().describe("Project name"),
  tasks: z
    .array(
      z.object({
        description: z.string().describe("Task description"),
        estimated_time: z.string().optional().describe("Estimate such as 2h 30m"),
      })
    )
    .min(1)
    .describe("Tasks under this project"),
});

type ProjectGroup = z.infer<typeof projectGroup>;
type PlannedTask = z.infer<typeof plannedTask>;

function flattenProjectsAndTasks(args: {
  projects?: ProjectGroup[];
  tasks?: PlannedTask[];
  project_name?: string;
}): attendance.PlannedTaskInput[] {
  const fromProjects = (args.projects ?? []).flatMap((project) => {
    const projectName = project.name.trim();
    return project.tasks
      .filter((task) => task.description.trim())
      .map((task) => ({
        description: task.description.trim(),
        estimated_time: task.estimated_time?.trim() || undefined,
        project_name: projectName || undefined,
      }));
  });
  const fallbackProject = args.project_name?.trim() || undefined;
  const fromTasks = (args.tasks ?? [])
    .filter((task) => task.description.trim())
    .map((task) => ({
      description: task.description.trim(),
      estimated_time: task.estimated_time?.trim() || undefined,
      project_name: task.project_name?.trim() || fallbackProject,
    }));
  return [...fromProjects, ...fromTasks];
}

const carriedUpdate = z.object({
  name: z.string().describe("Task Entry name"),
  description: z.string().optional(),
  estimated_time: z.string().optional(),
  project_name: z.string().optional(),
});

const eodUpdate = z.object({
  name: z
    .string()
    .optional()
    .describe(
      "Task Entry id from show_today tasks[].id. Optional if description matches today's task uniquely."
    ),
  status: z.enum(["Pending", "In Progress", "Done", "Dropped"]).optional(),
  actual_time: z.string().optional().describe("Time taken, e.g. 1h 15m"),
  remarks: z.string().optional(),
  description: z
    .string()
    .optional()
    .describe("Task text from show_today. Used to resolve the Task Entry id when name is omitted."),
  carry_forward: z
    .boolean()
    .optional()
    .describe("Set false to drop an unfinished task instead of rolling it over"),
});

const adhocTask = z.object({
  description: z.string(),
  status: z.enum(["Pending", "In Progress", "Done"]).optional(),
  estimated_time: z.string().optional(),
  actual_time: z.string().optional(),
  remarks: z.string().optional(),
  project_name: z.string().optional(),
});

const confirmSchema = z.object({
  confirm: z
    .literal(true)
    .describe("Must be true. This action cannot be undone from the MCP server."),
});

export function registerAttendanceWriteTools(server: MCPServer<FrappeUser> | MCPServer) {
  const checkIn = server.tool(
    {
      name: "check_in",
      title: "Check in",
      description: usage(
        "Punch in for today.",
        [
          "CRITICAL: Call this immediately when they say check in, start the day, or punch in. Planning is optional.",
          "MUST pass any projects/tasks they named in this same call.",
          "IMPORTANT: Also includes work already saved with add_tasks. Do not also call add_tasks.",
          "If show_today.isLateCheckout, MUST check_out the open prior day first — do not check_in yet.",
          "WFH needs an Attendance Request except Saturday/hybrid routine days.",
        ]
      ),
      inputSchema: z.object({
        projects: z
          .array(projectGroup)
          .optional()
          .describe("Several projects in this one call. Each has a name and its tasks."),
        new_tasks: z
          .array(plannedTask)
          .optional()
          .describe("Flat task list. Use project_name on each row, or use projects instead."),
        login_time: z.string().optional().describe("Optional HH:MM or HH:MM:SS login override"),
        carried_updates: z.array(carriedUpdate).optional().describe("Edits to carried-forward tasks"),
        work_location: z.enum(["Office", "WFH", "Remote"]).optional().describe("Defaults to Office"),
        half_day_session: z
          .enum(["First Half", "Second Half"])
          .optional()
          .describe("Only kept when the employee has approved half-day leave today"),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        loginTime: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const page = await getActivePageState(attendanceCtx);
        if (isLateCheckoutPage(page) && (page.morning_done === true || page.morning_done === 1) && !(page.eod_done === true || page.eod_done === 1)) {
          const openDate = stringValue(page.date) || "the open day";
          return fail(
            `Late checkout pending for ${openDate}. Call show_today then check_out for that day's tasks before checking in today.`
          );
        }
        if (page.eod_done === true || page.eod_done === 1) {
          return fail("Already checked out today.");
        }
        if (page.morning_done === true || page.morning_done === 1) {
          return fail("Already checked in. Add more work with add_tasks (saved for check_out) or call check_out.");
        }
        const date = attendanceDate(stringValue(page.actual_today) || stringValue(page.date));
        const staged = listDrafts(attendanceCtx, date, "morning");
        const new_tasks = mergePlannedTasks(
          staged,
          flattenProjectsAndTasks({
            projects: args.projects,
            tasks: args.new_tasks,
          })
        );
        const result = await attendance.submitMorningLog(attendanceCtx, {
          ...args,
          new_tasks,
        });
        takeDrafts(attendanceCtx, date, "morning");
        const loginTime = typeof result.login_time === "string" ? result.login_time : undefined;
        const names = projectNamesFromDrafts(new_tasks);
        return ok(
          `Checked in${loginTime ? ` at ${loginTime}` : ""} with ${new_tasks.length} task${new_tasks.length === 1 ? "" : "s"}${names.length ? ` across ${names.length} project${names.length === 1 ? "" : "s"} (${names.join(", ")})` : ""}.`,
          {
            success: true,
            loginTime,
          }
        );
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const checkOut = server.tool(
    {
      name: "check_out",
      title: "Check out",
      description: usage(
        "Finish the day: lunch, task updates, and any extra projects/tasks.",
        [
          "CRITICAL: Call this when they say check out or finish the day.",
          "IMPORTANT: Prefer show_today first. Pass task_updates with tasks[].id as name, or description — the server resolves Task Entry ids.",
          "If show_today.isLateCheckout, date is the open prior day — check_out closes that day (same as the web late-checkout banner).",
          "MUST include extras already saved with add_tasks after check_in in this one call.",
          "MUST NOT also call add_tasks.",
          "MUST NOT invent Task Entry ids. Use show_today tasks[].id or leave name empty and pass description.",
        ]
      ),
      inputSchema: z.object({
        lunch_from: z.string().describe("Lunch start time, e.g. 13:00"),
        lunch_to: z.string().describe("Lunch end time, e.g. 13:30"),
        logout_time: z
          .string()
          .optional()
          .describe("Ignored in production; ERPNext uses the current time. Required only in tests."),
        task_updates: z
          .array(eodUpdate)
          .describe(
            "Status and actual time for existing tasks. Use show_today tasks[].id as name when available."
          ),
        projects: z
          .array(projectGroup)
          .optional()
          .describe("Extra projects found during the day. Each has a name and its tasks. One call."),
        adhoc_tasks: z
          .array(adhocTask)
          .optional()
          .describe("Flat extra tasks. Prefer projects when adding more than one project."),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        netHours: z.string().optional(),
        logoutTime: z.string().optional(),
        pendingCount: z.number().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const page = await getActivePageState(attendanceCtx);
        if (!(page.morning_done === true || page.morning_done === 1)) {
          return fail("Not checked in. Call check_in first, or show_today to see status.");
        }
        if (page.eod_done === true || page.eod_done === 1) {
          return fail("Already checked out for this work log.");
        }
        const resolved = resolveEodTaskUpdates(args.task_updates, page);
        if ("error" in resolved) {
          return fail(resolved.error);
        }
        const date = attendanceDate(stringValue(page.date));
        const staged = listDrafts(attendanceCtx, date, "eod");
        const lunchFrom =
          args.lunch_from || stringValue(page.lunch_from) || "";
        const lunchTo = args.lunch_to || stringValue(page.lunch_to) || "";
        const adhoc_tasks = mergePlannedTasks(staged, [
          ...flattenProjectsAndTasks({ projects: args.projects }),
          ...(args.adhoc_tasks ?? []),
        ]);
        const result = await attendance.submitEodLog(attendanceCtx, {
          lunch_from: lunchFrom,
          lunch_to: lunchTo,
          logout_time: args.logout_time ?? "",
          task_updates: resolved.updates,
          adhoc_tasks,
        });
        takeDrafts(attendanceCtx, date, "eod");
        const netHours = typeof result.net_hours === "string" ? result.net_hours : undefined;
        const logoutTime = typeof result.logout_time === "string" ? result.logout_time : undefined;
        const pendingCount = typeof result.pending_count === "number" ? result.pending_count : undefined;
        const lateNote = isLateCheckoutPage(page)
          ? ` Late checkout closed for ${date}.`
          : "";
        return ok(
          `Checked out${logoutTime ? ` at ${logoutTime}` : ""}${netHours ? `. Net ${netHours}` : ""}.${lateNote}`,
          { success: true, netHours, logoutTime, pendingCount }
        );
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const resetCheckin = server.tool(
    {
      name: "reset_checkin",
      title: "Reset check-in",
      description: usage(
        "Reset today's morning check-in before EOD (same as the portal Reset check-in button). Unlocks the log so they can check_in again.",
        [
          "CRITICAL: Requires confirm=true. This cannot be undone from the MCP server.",
          "This does NOT set a new login time by itself. To check in at 10:00, reset then call check_in with login_time=10:00.",
          "Any employee can reset their own open check-in — this is not an HR-only action.",
        ]
      ),
      inputSchema: confirmSchema,
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (_args, ctx) => {
      try {
        await attendance.resetMorningCheckin(ctx as AttendanceCtx);
        return ok("Morning check-in was reset.", { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const updateHalfDay = server.tool(
    {
      name: "update_half_day",
      title: "Update half-day session",
      description: usage("Set or change the half-day session on an already submitted morning check-in.", [
        "MUST pass session as First Half or Second Half.",
      ]),
      inputSchema: z.object({
        session: z.enum(["First Half", "Second Half"]).describe("Half-day session"),
      }),
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ session }, ctx) => {
      try {
        await attendance.updateHalfDaySession(ctx as AttendanceCtx, session);
        return ok(`Half-day session set to ${session}.`, { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const saveRecurring = server.tool(
    {
      name: "save_recurring_task",
      title: "Save recurring task",
      description: usage("Create or update a recurring task template for the signed-in employee.", [
        "IMPORTANT: Use show_recurring first if they asked to see templates.",
      ]),
      inputSchema: z.object({
        name: z.string().optional().describe("Existing template name to update"),
        description: z.string().describe("Task description"),
        project_name: z.string().optional(),
        estimated_time: z.string().optional(),
        recurring_days: z
          .array(z.string())
          .optional()
          .describe("Day names, e.g. Monday, Wednesday"),
        is_active: z.boolean().optional(),
      }),
      outputSchema: z.object({ success: z.boolean(), name: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const result = await attendance.saveRecurringTask(ctx as AttendanceCtx, {
          ...args,
          is_active: args.is_active === false ? 0 : 1,
        });
        const name = typeof result.name === "string" ? result.name : undefined;
        return ok(`Saved recurring task${name ? ` ${name}` : ""}.`, { success: true, name });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const deleteRecurring = server.tool(
    {
      name: "delete_recurring_task",
      title: "Delete recurring task",
      description: usage("Delete one of the signed-in employee's recurring task templates.", [
        "CRITICAL: Requires confirm=true.",
      ]),
      inputSchema: confirmSchema.extend({
        name: z.string().describe("Recurring Task Template name"),
      }),
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ name }, ctx) => {
      try {
        await attendance.deleteRecurringTask(ctx as AttendanceCtx, name);
        return ok(`Deleted recurring task ${name}.`, { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const saveAdditional = server.tool(
    {
      name: "save_additional_work",
      title: "Save additional work",
      description: usage("Create or update an Additional Work entry for the signed-in employee.", [
        "IMPORTANT: Use show_additional_work first if they asked to see extra hours.",
      ]),
      inputSchema: z.object({
        name: z.string().optional(),
        work_date: z.string().describe("Work date YYYY-MM-DD"),
        description: z.string(),
        project_name: z.string().optional(),
        hours_spent: z.string().optional().describe("e.g. 1h 30m"),
        remarks: z.string().optional(),
        login_time: z.string().optional(),
        logout_time: z.string().optional(),
        status: z.string().optional(),
      }),
      outputSchema: z.object({ success: z.boolean(), name: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const result = await attendance.saveAdditionalWork(ctx as AttendanceCtx, args);
        const name = typeof result.name === "string" ? result.name : undefined;
        return ok(`Saved additional work${name ? ` ${name}` : ""}.`, { success: true, name });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const deleteAdditional = server.tool(
    {
      name: "delete_additional_work",
      title: "Delete additional work",
      description: usage("Delete an Additional Work entry.", ["CRITICAL: Requires confirm=true."]),
      inputSchema: confirmSchema.extend({
        name: z.string().describe("Additional Work name"),
      }),
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ name }, ctx) => {
      try {
        await attendance.deleteAdditionalWork(ctx as AttendanceCtx, name);
        return ok(`Deleted additional work ${name}.`, { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const addTasks = server.tool(
    {
      name: "add_tasks",
      title: "Add tasks",
      description: usage(
        "Save one or many projects and their tasks without punching in.",
        [
          "CRITICAL: This does not check them in. MUST call add_tasks when they asked to plan or add tasks only.",
          "MUST search and talk through a real task list when they asked you to research a product — not a placeholder.",
          "When they later say check in, MUST call check_in — not this tool.",
          "If already checked in, tasks are persisted mid-day to ERPNext (visible to your TL) — same as the web Save button.",
          "Before check-in, tasks stay staged locally until check_in.",
        ]
      ),
      inputSchema: z.object({
        projects: z
          .array(projectGroup)
          .optional()
          .describe("Several projects in this one call. Each has a name and at least one task."),
        project_name: z
          .string()
          .optional()
          .describe("Fallback project for the flat tasks list when a task has no project_name."),
        tasks: z
          .array(plannedTask)
          .optional()
          .describe("Flat task list. Use projects when creating more than one project."),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        checkedIn: z.boolean(),
        persisted: z.boolean(),
        count: z.number(),
        projectCount: z.number(),
        projectNames: z.array(z.string()),
        projectName: z.string().optional(),
        queuedFor: z.enum(["check_in", "check_out"]),
        created: z
          .array(
            z.object({
              taskId: z.string().optional(),
              seriesId: z.string().optional(),
              description: z.string(),
            })
          )
          .optional(),
        tasks: z.array(
          z.object({
            description: z.string(),
            estimated_time: z.string().optional(),
            project_name: z.string().optional(),
          })
        ),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const page = await getActivePageState(attendanceCtx);
        const incoming = flattenProjectsAndTasks(args);
        if (incoming.length === 0) {
          return fail("Add at least one task, either under projects or in tasks.");
        }
        if (page.eod_done === true || page.eod_done === 1) {
          return fail("Already checked out today. Extra work goes in save_additional_work or tomorrow's check_in.");
        }
        const date = attendanceDate(stringValue(page.date));
        const checkedIn = page.morning_done === true || page.morning_done === 1;
        if (checkedIn) {
          const result = await attendance.addAdhocTasks(
            attendanceCtx,
            incoming.map((task, index) => ({
              client_id: `mcp-${index}`,
              description: task.description,
              project_name: task.project_name,
              estimated_time: task.estimated_time,
            }))
          );
          const created = asArray(result.created).flatMap((row) => {
            const record = asRecord(row);
            if (!record) {
              return [];
            }
            return [
              {
                taskId: stringValue(record.task_name) || undefined,
                seriesId: stringValue(record.series_id) || undefined,
                description: stringValue(record.description),
              },
            ];
          });
          const names = projectNamesFromDrafts(incoming);
          return ok(
            `Persisted ${created.length || incoming.length} mid-day task${(created.length || incoming.length) === 1 ? "" : "s"}${names.length ? ` (${names.join(", ")})` : ""} to today's work log.`,
            {
              success: true,
              checkedIn: true,
              persisted: true,
              count: created.length || incoming.length,
              projectCount: names.length,
              projectNames: names,
              projectName: names.length === 1 ? names[0] : undefined,
              queuedFor: "check_out" as const,
              created,
              tasks: incoming,
            }
          );
        }
        const staged = addDrafts(attendanceCtx, date, "morning", incoming);
        const snapshot = plannedSnapshot(staged);
        return ok(
          `Saved ${incoming.length} task${incoming.length === 1 ? "" : "s"} for ${snapshot.projectNames.length || 0} project${
            snapshot.projectNames.length === 1 ? "" : "s"
          }${snapshot.projectNames.length ? ` (${snapshot.projectNames.join(", ")})` : ""}. Not checked in. Call check_in when they ask to start the day.`,
          {
            success: true,
            checkedIn: false,
            persisted: false,
            count: snapshot.count,
            projectCount: snapshot.projectNames.length,
            projectNames: snapshot.projectNames,
            projectName: snapshot.projectNames.length === 1 ? snapshot.projectNames[0] : undefined,
            queuedFor: "check_in" as const,
            tasks: snapshot.tasks,
          }
        );
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const deleteCarried = server.tool(
    {
      name: "delete_carried_task",
      title: "Delete carried task",
      description: usage("Delete a Task Entry from the active work log before EOD.", [
        "CRITICAL: Requires confirm=true.",
        "IMPORTANT: Prefer show_today tasks[].id as name. Description also works if unique.",
      ]),
      inputSchema: confirmSchema.extend({
        name: z
          .string()
          .optional()
          .describe("Task Entry id from show_today tasks[].id"),
        description: z
          .string()
          .optional()
          .describe("Task text from show_today — used when name is omitted or is the description"),
      }),
      outputSchema: z.object({ success: z.boolean(), taskId: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const page = await getActivePageState(attendanceCtx);
        const hint = args.name?.trim() || args.description?.trim() || "";
        if (!hint) {
          return fail("Pass Task Entry id (show_today tasks[].id) or description.");
        }
        const resolved = resolveEodTaskUpdates(
          [{ name: args.name?.trim() || undefined, description: args.description?.trim() || hint }],
          page
        );
        if ("error" in resolved) {
          return fail(resolved.error);
        }
        const taskId = resolved.updates[0]?.name;
        if (!taskId) {
          return fail("Could not resolve that task on today's work log.");
        }
        await attendance.deleteCarriedTask(attendanceCtx, taskId);
        return ok(`Deleted task ${taskId}.`, { success: true, taskId });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const deleteCarriedProject = server.tool(
    {
      name: "delete_carried_project",
      title: "Delete project tasks",
      description: usage(
        "Delete all Task Entries for one project on the active work-log date (dashboard project delete).",
        [
          "CRITICAL: Requires confirm=true.",
          "IMPORTANT: Prefer show_today / show_projects for the project name and date.",
        ]
      ),
      inputSchema: confirmSchema.extend({
        project_name: z.string().describe("Project name on the work log"),
        date: z
          .string()
          .optional()
          .describe("YYYY-MM-DD. Defaults to the active check-in date from show_today."),
      }),
      outputSchema: z.object({ success: z.boolean(), date: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const page = await getActivePageState(attendanceCtx);
        const date =
          args.date?.trim() ||
          attendanceDate(stringValue(page.date)) ||
          stringValue(page.date);
        if (!date) {
          return fail("Could not resolve the work-log date. Pass date=YYYY-MM-DD.");
        }
        await attendance.deleteCarriedProject(
          attendanceCtx,
          args.project_name.trim(),
          date
        );
        return ok(
          `Deleted tasks for project ${args.project_name.trim()} on ${date}.`,
          { success: true, date }
        );
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const assignTask = server.tool(
    {
      name: "assign_task",
      title: "Assign task to teammate",
      description: usage(
        "Assign an ad-hoc task to one of your teammates for today (Team Leader).",
        [
          "CRITICAL: Call this when they ask to assign / give a task to a teammate.",
          "IMPORTANT: Use list_teammates if the name is unclear. Assignee must be on your team.",
          "MUST NOT use this for your own tasks — that is add_tasks or check_in.",
          "Adds a Pending Task Entry on their Daily Work Log stamped as assigned by you.",
        ]
      ),
      inputSchema: z.object({
        employeeName: z
          .string()
          .describe("Teammate name or Employee ID. Must report to you."),
        description: z.string().describe("Task description"),
        project_name: z.string().optional().describe("Optional project name"),
        estimated_time: z.string().optional().describe("Estimate such as 1h 30m"),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        employeeId: z.string().optional(),
        employeeName: z.string().optional(),
        taskId: z.string().optional(),
        seriesId: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const person = await resolveEmployee(attendanceCtx, args.employeeName);
        const description = args.description.trim();
        if (!description) {
          return fail("Task description cannot be empty.");
        }
        const result = await attendance.assignTaskToEmployee(attendanceCtx, {
          assignee_employee: person.employeeId,
          description,
          project_name: args.project_name?.trim() || undefined,
          estimated_time: args.estimated_time?.trim() || undefined,
        });
        const employeeName =
          typeof result.employee_name === "string" && result.employee_name
            ? result.employee_name
            : person.name;
        const taskId = typeof result.task_name === "string" ? result.task_name : undefined;
        const seriesId = typeof result.series_id === "string" ? result.series_id : undefined;
        const projectBit = args.project_name?.trim()
          ? ` on ${args.project_name.trim()}`
          : "";
        return ok(
          `Assigned "${description}"${projectBit} to ${employeeName} for today.`,
          {
            success: true,
            employeeId: person.employeeId,
            employeeName,
            taskId,
            seriesId,
          }
        );
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const saveCheckoutDraft = server.tool(
    {
      name: "save_checkout_draft",
      title: "Save checkout draft",
      description: usage(
        "Autosave in-progress checkout edits (task status/time/remarks and lunch) without submitting EOD.",
        [
          "IMPORTANT: Prefer show_today first for Task Entry ids.",
          "Does not check out. Call check_out to finish the day.",
        ]
      ),
      inputSchema: z.object({
        lunch_from: z.string().optional(),
        lunch_to: z.string().optional(),
        task_updates: z.array(eodUpdate).optional(),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        serverTime: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const page = await getActivePageState(attendanceCtx);
        const incoming = args.task_updates ?? [];
        let taskUpdates: attendance.EodTaskUpdate[] = [];
        if (incoming.length) {
          const resolved = resolveEodTaskUpdates(incoming, page);
          if ("error" in resolved) {
            return fail(resolved.error);
          }
          taskUpdates = resolved.updates;
        }
        const result = await attendance.autosaveEodProgress(attendanceCtx, {
          task_updates: taskUpdates,
          lunch_from: args.lunch_from,
          lunch_to: args.lunch_to,
        });
        const serverTime =
          typeof result.server_time === "string" ? result.server_time : undefined;
        return ok(`Saved checkout draft${serverTime ? ` at ${serverTime}` : ""}.`, {
          success: true,
          serverTime,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const saveBacklog = server.tool(
    {
      name: "save_backlog_item",
      title: "Save backlog item",
      description: usage("Create or update a Task Backlog Item for later (not today's log).", [
        "IMPORTANT: Use show_backlog first when editing. Pass name to update.",
        "For several new items at once, prefer save_backlog_items.",
      ]),
      inputSchema: z.object({
        name: z.string().optional().describe("Existing backlog item id to update"),
        description: z.string().describe("Task description"),
        project_name: z.string().optional(),
        estimated_time: z.string().optional(),
        remarks: z.string().optional(),
      }),
      outputSchema: z.object({ success: z.boolean(), name: z.string().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const result = await attendance.saveBacklogItem(ctx as AttendanceCtx, {
          name: args.name,
          description: args.description,
          project_name: args.project_name,
          estimated_time: args.estimated_time,
          remarks: args.remarks,
        });
        const name = typeof result.name === "string" ? result.name : undefined;
        return ok(`Saved backlog item${name ? ` ${name}` : ""}.`, { success: true, name });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const saveBacklogBatch = server.tool(
    {
      name: "save_backlog_items",
      title: "Save backlog items",
      description: usage(
        "Create several backlog items in one call (portal batch Save).",
        ["Use when parking multiple future tasks at once."]
      ),
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              description: z.string(),
              project_name: z.string().optional(),
              estimated_time: z.string().optional(),
            })
          )
          .min(1),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        count: z.number(),
        created: z.array(z.object({ name: z.string().optional(), description: z.string().optional() })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const items = args.items
          .map((item, index) => ({
            client_id: `mcp-${index}`,
            description: item.description.trim(),
            project_name: item.project_name?.trim() || undefined,
            estimated_time: item.estimated_time?.trim() || undefined,
          }))
          .filter((item) => item.description);
        if (!items.length) {
          return fail("Add at least one backlog item with a description.");
        }
        const result = await attendance.saveBacklogItems(ctx as AttendanceCtx, items);
        const created = asArray(result.created).flatMap((row) => {
          const record = asRecord(row);
          if (!record) {
            return [];
          }
          return [
            {
              name: stringValue(record.name) || undefined,
              description: stringValue(record.description) || undefined,
            },
          ];
        });
        return ok(`Saved ${created.length || items.length} backlog item(s).`, {
          success: true,
          count: created.length || items.length,
          created,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const deleteBacklog = server.tool(
    {
      name: "delete_backlog_item",
      title: "Delete backlog item",
      description: usage("Delete one of your backlog items.", ["CRITICAL: Requires confirm=true."]),
      inputSchema: confirmSchema.extend({
        name: z.string().describe("Backlog item id from show_backlog"),
      }),
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ name }, ctx) => {
      try {
        await attendance.deleteBacklogItem(ctx as AttendanceCtx, name);
        return ok(`Deleted backlog item ${name}.`, { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const pullBacklog = server.tool(
    {
      name: "pull_backlog_to_today",
      title: "Pull backlog to today",
      description: usage(
        "Move a backlog item onto today's Daily Work Log as a Pending ad-hoc task, then remove it from the backlog.",
        ["IMPORTANT: Use show_backlog for the item id."]
      ),
      inputSchema: z.object({
        name: z.string().describe("Backlog item id"),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        taskId: z.string().optional(),
        seriesId: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ name }, ctx) => {
      try {
        const result = await attendance.pullBacklogItemToToday(ctx as AttendanceCtx, name);
        const taskId = typeof result.task_name === "string" ? result.task_name : undefined;
        const seriesId = typeof result.series_id === "string" ? result.series_id : undefined;
        return ok(`Pulled backlog item onto today${taskId ? ` as ${taskId}` : ""}.`, {
          success: true,
          taskId,
          seriesId,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const moveToBacklog = server.tool(
    {
      name: "move_task_to_backlog",
      title: "Move task to backlog",
      description: usage(
        "Move a today's (or carried) Task Entry into your backlog and off the work log.",
        ["IMPORTANT: Use show_today tasks[].id as name."]
      ),
      inputSchema: z.object({
        name: z.string().describe("Task Entry id from show_today"),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        backlogName: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ name }, ctx) => {
      try {
        const result = await attendance.moveTaskToBacklog(ctx as AttendanceCtx, name);
        const backlogName =
          typeof result.backlog_name === "string" ? result.backlog_name : undefined;
        return ok(`Moved task to backlog${backlogName ? ` (${backlogName})` : ""}.`, {
          success: true,
          backlogName,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const pushBacklog = server.tool(
    {
      name: "push_backlog_to_teammate",
      title: "Push backlog to teammate",
      description: usage(
        "Team Leader: add a future task to a teammate's backlog (no date / not today).",
        [
          "IMPORTANT: Use list_teammates if the name is unclear.",
          "For today use assign_task instead.",
        ]
      ),
      inputSchema: z.object({
        employeeName: z.string().describe("Teammate name or Employee ID"),
        description: z.string(),
        project_name: z.string().optional(),
        estimated_time: z.string().optional(),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        name: z.string().optional(),
        employeeName: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const attendanceCtx = ctx as AttendanceCtx;
        const person = await resolveEmployee(attendanceCtx, args.employeeName);
        const result = await attendance.pushTaskToBacklog(attendanceCtx, {
          assignee_employee: person.employeeId,
          description: args.description.trim(),
          project_name: args.project_name?.trim() || undefined,
          estimated_time: args.estimated_time?.trim() || undefined,
        });
        const name = typeof result.name === "string" ? result.name : undefined;
        const employeeName =
          typeof result.employee_name === "string" && result.employee_name
            ? result.employee_name
            : person.name;
        return ok(`Pushed backlog task to ${employeeName}.`, {
          success: true,
          name,
          employeeName,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const attachFile = server.tool(
    {
      name: "attach_file_to_task",
      title: "Attach file to task",
      description: usage(
        "Attach a file to a Task Entry (base64 content).",
        [
          "IMPORTANT: taskName is show_today tasks[].id.",
          "Prefer small files. contentBase64 is the raw file bytes encoded as base64.",
        ]
      ),
      inputSchema: z.object({
        taskName: z.string().describe("Task Entry id"),
        filename: z.string().describe("e.g. screenshot.png"),
        contentBase64: z.string().describe("Base64-encoded file bytes"),
        mimeType: z.string().optional().describe("e.g. image/png"),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        fileName: z.string().optional(),
        fileUrl: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, ctx) => {
      try {
        const result = await uploadTaskAttachmentFile(ctx as AttendanceCtx, {
          taskName: args.taskName,
          filename: args.filename,
          contentBase64: args.contentBase64,
          mimeType: args.mimeType,
        });
        const fileName = stringValue(result.name) || undefined;
        const fileUrl = stringValue(result.file_url) || undefined;
        return ok(`Attached ${args.filename} to task ${args.taskName}.`, {
          success: true,
          fileName,
          fileUrl,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const deleteAttachment = server.tool(
    {
      name: "delete_task_attachment",
      title: "Delete task attachment",
      description: usage("Delete a file attached to your task.", [
        "CRITICAL: Requires confirm=true.",
        "IMPORTANT: Use list_task_attachments for fileName.",
      ]),
      inputSchema: confirmSchema.extend({
        taskName: z.string(),
        fileName: z.string().describe("File doc name from list_task_attachments"),
      }),
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ taskName, fileName }, ctx) => {
      try {
        await attendance.deleteTaskAttachment(ctx as AttendanceCtx, fileName, taskName);
        return ok(`Deleted attachment ${fileName}.`, { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const downloadAttachment = server.tool(
    {
      name: "download_task_attachment",
      title: "Download task attachment",
      description: usage(
        "Download a task attachment and return a temporary MCP URL.",
        ["IMPORTANT: Use list_task_attachments first. Paste the download URL from content."]
      ),
      inputSchema: z.object({
        taskName: z.string(),
        fileName: z.string(),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        url: z.string(),
        name: z.string(),
        mimeType: z.string(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ taskName, fileName }, ctx) => {
      try {
        const file = await downloadTaskAttachmentFile(ctx as AttendanceCtx, {
          taskName,
          fileName,
        });
        const stored = storeExportFile({
          name: file.filename,
          mimeType: file.mimeType,
          base64: file.bytes.toString("base64"),
        });
        return ok(`Download: ${stored.url}`, {
          success: true,
          url: stored.url,
          name: stored.name,
          mimeType: stored.mimeType,
        });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  const markSeen = server.tool(
    {
      name: "mark_announcements_seen",
      title: "Mark announcements seen",
      description: usage("Clear the What's New unread badge after the user has seen announcements.", [
        "Call after show_announcements when they acknowledge the updates.",
      ]),
      inputSchema: z.object({}),
      outputSchema: z.object({ success: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (_args, ctx) => {
      try {
        await attendance.markAnnouncementsSeen(ctx as AttendanceCtx);
        return ok("Marked announcements as seen.", { success: true });
      } catch (error) {
        return frappeFailure(error);
      }
    }
  );

  return {
    checkIn,
    checkOut,
    resetCheckin,
    updateHalfDay,
    saveRecurring,
    deleteRecurring,
    saveAdditional,
    deleteAdditional,
    addTasks,
    deleteCarried,
    deleteCarriedProject,
    assignTask,
    saveCheckoutDraft,
    saveBacklog,
    saveBacklogBatch,
    deleteBacklog,
    pullBacklog,
    moveToBacklog,
    pushBacklog,
    attachFile,
    deleteAttachment,
    downloadAttachment,
    markSeen,
  };
}
