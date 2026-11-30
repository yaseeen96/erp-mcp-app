import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FrappeRequestError } from "../lib/frappe-client.js";
import { frappeFailure } from "../lib/tool-utils.js";

describe("frappeFailure", () => {
  test("keeps self-service PermissionError text (not team-lead rewrite)", () => {
    const result = frappeFailure(
      new FrappeRequestError("Not authorised to delete this task.", 403)
    );
    assert.equal(result.isError, true);
    assert.equal(result.content[0]?.type, "text");
    if (result.content[0]?.type === "text") {
      assert.match(result.content[0].text, /Not authorised to delete this task/);
      assert.doesNotMatch(result.content[0].text, /team lead/i);
    }
  });

  test("maps explicit not-a-team-leader access denied", () => {
    const result = frappeFailure(
      new FrappeRequestError("Access denied. You are not a Team Leader.", 403)
    );
    assert.equal(result.isError, true);
    if (result.content[0]?.type === "text") {
      assert.match(result.content[0].text, /not a team lead/i);
    }
  });

  test("passes through MCP resolveEmployee team-lead message", () => {
    const result = frappeFailure(
      new Error("Maaz does not report to you. You are not their team lead.")
    );
    assert.equal(result.isError, true);
    if (result.content[0]?.type === "text") {
      assert.match(result.content[0].text, /Maaz does not report/);
    }
  });

  test("bare Not permitted is not explained as HR-only", () => {
    const result = frappeFailure(new FrappeRequestError("Not permitted", 403));
    assert.equal(result.isError, true);
    if (result.content[0]?.type === "text") {
      assert.doesNotMatch(result.content[0].text, /HR Manager/i);
      assert.match(result.content[0].text, /POST|portal|OAuth/i);
    }
  });
});
