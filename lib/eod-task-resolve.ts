import type { EodTaskUpdate } from "./attendance.js";
import { asArray, asRecord, stringValue } from "./summaries.js";
import type { JsonRecord } from "./types.js";

export type PageTask = {
  id: string;
  description: string;
  status: string;
  project: string;
  actualTime: string;
  isCarried: boolean;
};

export function pageTasksFromState(page: JsonRecord): PageTask[] {
  return asArray(page.tasks).flatMap((row) => {
    const task = asRecord(row);
    if (!task) {
      return [];
    }
    const id = stringValue(task.name).trim();
    if (!id) {
      return [];
    }
    return [
      {
        id,
        description: stringValue(task.description, "Task").trim(),
        status: stringValue(task.status, "Pending"),
        project: stringValue(task.project_name).trim(),
        actualTime: stringValue(task.actual_time).trim(),
        isCarried: task.is_carried === true || task.is_carried === 1,
      },
    ];
  });
}

function normalizeDesc(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.“”"']+$/g, "")
    .replace(/^[.“”"']+/g, "");
}

function matchByDescription(pageTasks: PageTask[], raw: string): PageTask | undefined {
  const needle = normalizeDesc(raw);
  if (!needle) {
    return undefined;
  }
  const exact = pageTasks.filter((task) => normalizeDesc(task.description) === needle);
  if (exact.length === 1) {
    return exact[0];
  }
  if (exact.length > 1) {
    return undefined;
  }
  const partial = pageTasks.filter((task) => {
    const hay = normalizeDesc(task.description);
    return hay.includes(needle) || needle.includes(hay);
  });
  return partial.length === 1 ? partial[0] : undefined;
}

/**
 * Frappe submit_eod_log requires Task Entry child-row `name` IDs.
 * Models often only have descriptions from show_today — resolve those here.
 * Also recovers when the model puts the description in `name`.
 */
export function resolveEodTaskUpdates(
  updates: EodTaskUpdate[],
  page: JsonRecord
): { updates: Array<EodTaskUpdate & { name: string }> } | { error: string } {
  const pageTasks = pageTasksFromState(page);
  if (!pageTasks.length) {
    return {
      error:
        "No tasks on today's work log. Call show_today, then check_out with task_updates for those tasks.",
    };
  }

  const byId = new Map(pageTasks.map((task) => [task.id, task]));
  const resolved: Array<EodTaskUpdate & { name: string }> = [];
  const problems: string[] = [];

  for (const update of updates) {
    const idHint = stringValue(update.name).trim();
    const descHint = stringValue(update.description).trim();
    let match = idHint ? byId.get(idHint) : undefined;

    if (!match && idHint) {
      match = matchByDescription(pageTasks, idHint);
    }
    if (!match && descHint) {
      match = matchByDescription(pageTasks, descHint);
    }

    if (!match) {
      problems.push(descHint || idHint || "(empty update)");
      continue;
    }

    resolved.push({
      ...update,
      name: match.id,
      description: update.description?.trim() || match.description,
    });
  }

  if (problems.length) {
    const known = pageTasks
      .map((task) => `${task.id} — ${task.description}`)
      .join("; ");
    return {
      error: `Could not match these tasks to today's work log: ${problems.join("; ")}. Use Task Entry ids from show_today (tasks[].id). Known today: ${known}`,
    };
  }

  return { updates: resolved };
}
