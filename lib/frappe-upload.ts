import { env } from "./env.js";
import {
  FrappeAuthError,
  FrappeRequestError,
  resolveFrappeAuth,
} from "./frappe-client.js";
import type { AttendanceCtx, JsonRecord } from "./types.js";

function asRecord(value: unknown): JsonRecord | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as JsonRecord;
  }
  return undefined;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { message: text };
  }
}

function extractErrorMessage(body: unknown, fallback: string): string {
  const root = asRecord(body);
  if (typeof root?.message === "string" && root.message.trim()) {
    return root.message;
  }
  const exception = root?.exception;
  if (typeof exception === "string" && exception.trim()) {
    return exception.trim().split("\n").at(-1) ?? exception;
  }
  return fallback;
}

/** Multipart upload for st_attendance_tracker.api.upload_task_attachment. */
export async function uploadTaskAttachmentFile(
  ctx: AttendanceCtx,
  args: {
    taskName: string;
    filename: string;
    contentBase64: string;
    mimeType?: string;
  }
): Promise<JsonRecord> {
  const auth = resolveFrappeAuth(ctx);
  const bytes = Buffer.from(args.contentBase64, "base64");
  if (!bytes.length) {
    throw new FrappeRequestError("Attachment content is empty.");
  }
  const form = new FormData();
  form.append("task_name", args.taskName);
  form.append("is_private", "1");
  form.append(
    "file",
    new Blob([new Uint8Array(bytes)], {
      type: args.mimeType || "application/octet-stream",
    }),
    args.filename
  );

  const response = await fetch(
    `${env.erpnextUrl}/api/method/st_attendance_tracker.api.upload_task_attachment`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        ...auth,
      },
      body: form,
      signal: ctx.signal,
    }
  );
  const body = await readBody(response);
  if (!response.ok) {
    throw new FrappeRequestError(
      extractErrorMessage(body, `Upload failed (${response.status})`),
      response.status
    );
  }
  const root = asRecord(body);
  const message = root && "message" in root ? root.message : body;
  return (asRecord(message) ?? { success: true }) as JsonRecord;
}

/** Download via view_task_attachment (binary response). */
export async function downloadTaskAttachmentFile(
  ctx: AttendanceCtx,
  args: { fileName: string; taskName: string }
): Promise<{ bytes: Buffer; filename: string; mimeType: string }> {
  const auth = resolveFrappeAuth(ctx);
  const params = new URLSearchParams({
    file_name: args.fileName,
    task_name: args.taskName,
  });
  const response = await fetch(
    `${env.erpnextUrl}/api/method/st_attendance_tracker.api.view_task_attachment?${params}`,
    {
      method: "GET",
      headers: {
        ...auth,
      },
      signal: ctx.signal,
    }
  );
  if (!response.ok) {
    const body = await readBody(response);
    if (response.status === 401 || response.status === 403) {
      throw new FrappeAuthError(
        extractErrorMessage(body, "Not authorised to download this attachment.")
      );
    }
    throw new FrappeRequestError(
      extractErrorMessage(body, `Download failed (${response.status})`),
      response.status
    );
  }
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || args.fileName;
  const mimeType = response.headers.get("content-type") || "application/octet-stream";
  const bytes = Buffer.from(await response.arrayBuffer());
  return { bytes, filename, mimeType };
}
