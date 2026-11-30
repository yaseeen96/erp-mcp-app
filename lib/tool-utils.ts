import { fail } from "./result.js";
import { FrappeAuthError, FrappeRequestError } from "./frappe-client.js";

export async function withFrappe<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof FrappeAuthError || error instanceof FrappeRequestError) {
      throw error;
    }
    throw error;
  }
}

/**
 * Map Frappe/MCP errors to model-readable failures.
 * Do NOT rewrite every 403 as a team-lead error — self tools
 * (reset_checkin, delete_carried_task, …) also return 403 PermissionError.
 */
export function frappeFailure(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/does not report to you|not their team lead/i.test(message)) {
    return fail(message);
  }
  if (/not a team leader/i.test(message)) {
    return fail("You are not a team lead, so you cannot open another person's attendance.");
  }
  if (/access denied\.?\s*hr manager or management/i.test(message)) {
    return fail(message);
  }
  if (/access denied\.?\s*you are not a team leader/i.test(message)) {
    return fail("You are not a team lead, so you cannot open another person's attendance.");
  }
  // Bare Frappe handler message — often HTTP method mismatch (GET vs POST), not HR.
  if (/^not permitted\.?$/i.test(message.trim())) {
    return fail(
      "ERPNext returned Not permitted. For reset_checkin this is usually a transport issue (fixed: must POST like the portal), not missing HR role. Retry after MCP redeploy; if it persists, confirm the OAuth user matches the Employee who checked in."
    );
  }
  if (error instanceof FrappeAuthError || error instanceof FrappeRequestError) {
    return fail(error.message);
  }
  if (error instanceof Error) {
    return fail(error.message);
  }
  return fail("ERPNext request failed.");
}
