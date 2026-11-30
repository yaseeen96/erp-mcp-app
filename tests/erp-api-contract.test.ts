import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ERP_API_CONTRACT,
  integratedMethods,
  isWriteMethod,
  writeMethods,
} from "../lib/erp-api-contract.js";
import { resolveFrappeHttpMethod } from "../lib/frappe-client.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apiPy = readFileSync(
  join(root, "references/st_attendance_tracker/st_attendance_tracker/api.py"),
  "utf8"
);
const announcementsPy = readFileSync(
  join(
    root,
    "references/st_attendance_tracker/st_attendance_tracker/announcements.py"
  ),
  "utf8"
);
const attendanceTs = readFileSync(join(root, "lib/attendance.ts"), "utf8");
const toolsSrc = [
  readFileSync(join(root, "tools/attendance-write.ts"), "utf8"),
  readFileSync(join(root, "tools/attendance-read.ts"), "utf8"),
].join("\n");

function frappeDefs(source: string) {
  const names = new Set<string>();
  // Allow other decorators (e.g. @rate_limit) between whitelist and def.
  const re = /@frappe\.whitelist(?:\(([^)]*)\))?\s*(?:@[^\n]+\s*)*\ndef\s+(\w+)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    names.add(match[2]);
  }
  return names;
}

describe("ERP API contract completeness", () => {
  test("every non-omit contract method is referenced from attendance.ts or upload helper", () => {
    const uploadTs = readFileSync(join(root, "lib/frappe-upload.ts"), "utf8");
    const blob = `${attendanceTs}\n${uploadTs}`;
    for (const method of integratedMethods()) {
      const short = method.split(".").pop()!;
      assert.ok(
        blob.includes(short) || blob.includes(method),
        `MCP lib missing wrapper usage for ${method}`
      );
    }
  });

  test("Frappe api.py whitelist set is covered by contract (except none)", () => {
    const defs = frappeDefs(apiPy);
    const contractShort = new Set(
      ERP_API_CONTRACT.filter((row) => row.method.startsWith("st_attendance_tracker.api.")).map(
        (row) => row.method.split(".").pop()!
      )
    );
    for (const name of defs) {
      if (name === "get_credentials_by_telegram_id") {
        assert.ok(contractShort.has(name) || ERP_API_CONTRACT.some((r) => r.method.endsWith(name)));
        continue;
      }
      assert.ok(contractShort.has(name), `Add ${name} to ERP_API_CONTRACT`);
    }
  });

  test("announcements whitelist covered", () => {
    const defs = frappeDefs(announcementsPy);
    for (const name of defs) {
      assert.ok(
        ERP_API_CONTRACT.some((row) => row.method.endsWith(`.${name}`)),
        `Add announcements.${name} to contract`
      );
    }
  });

  test("integrated write APIs have an MCP tool name in tools/", () => {
    for (const row of ERP_API_CONTRACT) {
      if (row.kind !== "write") continue;
      if (row.mcp.includes("(") && row.mcp.includes("when checked")) {
        assert.ok(toolsSrc.includes("add_tasks"));
        continue;
      }
      const tool = row.mcp.split(/[/\s]/)[0];
      assert.ok(
        new RegExp(`name:\\s*"${tool}"`).test(toolsSrc),
        `Missing MCP tool ${tool} for ${row.method}`
      );
    }
  });
});

describe("HTTP transport: writes never GET", () => {
  test("isWriteMethod covers all write contract entries", () => {
    for (const method of writeMethods()) {
      assert.equal(isWriteMethod(method), true);
    }
  });

  test("resolveFrappeHttpMethod POSTs every write, even with empty args", () => {
    for (const method of writeMethods()) {
      assert.equal(
        resolveFrappeHttpMethod(method, undefined),
        "POST",
        `${method} must POST with undefined args`
      );
      assert.equal(
        resolveFrappeHttpMethod(method, {}),
        "POST",
        `${method} must POST with {}`
      );
      assert.equal(
        resolveFrappeHttpMethod(method, { name: "x" }, { preferGet: true }),
        "POST",
        `${method} must ignore preferGet`
      );
    }
  });

  test("POST-only Frappe methods stay POST", () => {
    for (const row of ERP_API_CONTRACT.filter((r) => r.http === "POST")) {
      assert.equal(resolveFrappeHttpMethod(row.method, { task_name: "x" }), "POST");
    }
  });

  test("reads may prefer GET", () => {
    assert.equal(
      resolveFrappeHttpMethod(
        "st_attendance_tracker.api.get_page_state",
        undefined,
        { preferGet: true }
      ),
      "GET"
    );
  });

  test("default without preferGet is POST (portal-safe)", () => {
    assert.equal(
      resolveFrappeHttpMethod("st_attendance_tracker.api.get_page_state", undefined),
      "POST"
    );
  });
});
