import * as attendance from "./attendance.js";
import { addIsoDays, todayIso } from "./calendar.js";
import { asArray, asRecord, boolValue, stringValue } from "./summaries.js";
import type { AttendanceCtx, JsonRecord } from "./types.js";

export function isLateCheckoutPage(page: JsonRecord): boolean {
  if (boolValue(page.is_late_checkout)) {
    return true;
  }
  const date = stringValue(page.date);
  const actual = stringValue(page.actual_today);
  return Boolean(date && actual && date !== actual);
}

/** Pure merge used when get_page_state still returns calendar today. */
export function mergeOpenYesterdayIntoPage(
  page: JsonRecord,
  yesterdayDetail: JsonRecord,
  actualToday: string,
  yesterday: string
): JsonRecord {
  const morning = asRecord(yesterdayDetail.morning_log);
  const eod = asRecord(yesterdayDetail.eod_log);
  if (!morning || eod) {
    return {
      ...page,
      date: stringValue(page.date, actualToday) || actualToday,
      actual_today: actualToday,
      is_late_checkout: false,
    };
  }
  return {
    ...page,
    date: stringValue(yesterdayDetail.date, yesterday) || yesterday,
    actual_today: actualToday,
    is_late_checkout: true,
    morning_done: 1,
    eod_done: 0,
    login_time: stringValue(morning.login_time, stringValue(page.login_time)),
    tasks: asArray(yesterdayDetail.tasks),
  };
}

/**
 * Workspace state for check-in / check-out, aligned with /daily-checkin.
 *
 * Frappe submit_eod_log / reset_morning_checkin use _resolve_active_checkin_date
 * (open yesterday wins). Older get_page_state always returned calendar today.
 * Prefer a fixed get_page_state (is_late_checkout / actual_today); otherwise
 * detect an open yesterday via get_history_day_detail.
 */
export async function getActivePageState(ctx: AttendanceCtx): Promise<JsonRecord> {
  const page = await attendance.getPageState(ctx);
  const calendarToday = todayIso();
  const actualToday = stringValue(page.actual_today, calendarToday) || calendarToday;
  const pageDate = stringValue(page.date, actualToday) || actualToday;

  if (boolValue(page.is_late_checkout) || (pageDate && pageDate !== actualToday)) {
    return {
      ...page,
      date: pageDate,
      actual_today: actualToday,
      is_late_checkout: true,
    };
  }

  // Already on an open same-day shift — nothing to override.
  if (boolValue(page.morning_done) && !boolValue(page.eod_done)) {
    return {
      ...page,
      date: pageDate || actualToday,
      actual_today: actualToday,
      is_late_checkout: false,
    };
  }

  // Checked in and out today (or still morning_done only after EOD) — no probe.
  if (boolValue(page.morning_done)) {
    return {
      ...page,
      date: pageDate || actualToday,
      actual_today: actualToday,
      is_late_checkout: false,
    };
  }

  const yesterday = addIsoDays(actualToday, -1);
  let detail: JsonRecord;
  try {
    detail = await attendance.getHistoryDayDetail(ctx, yesterday);
  } catch {
    return {
      ...page,
      date: pageDate || actualToday,
      actual_today: actualToday,
      is_late_checkout: false,
    };
  }

  return mergeOpenYesterdayIntoPage(page, detail, actualToday, yesterday);
}
