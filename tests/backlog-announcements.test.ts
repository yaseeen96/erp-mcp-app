import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  summarizeAnnouncements,
  summarizeBacklog,
  summarizeTaskAttachments,
} from "../lib/summaries.js";

describe("summarizeBacklog", () => {
  test("lists ids and stale flags", () => {
    const data = summarizeBacklog([
      {
        name: "TBI-1",
        description: "Parked API work",
        project_name: "MCP",
        estimated_time: "2h",
        age_days: 10,
        is_stale: 1,
        assigned_by_name: "Lead",
      },
    ]);
    assert.equal(data.count, 1);
    assert.equal(data.stale, 1);
    assert.equal(data.items[0]?.id, "TBI-1");
    assert.match(data.summary, /TBI-1/);
  });
});

describe("summarizeAnnouncements", () => {
  test("counts unread", () => {
    const data = summarizeAnnouncements({
      unread_count: 1,
      items: [
        {
          name: "ANN-1",
          title: "Late checkout",
          description: "Fixed",
          category: "Feature",
          audience: "Everyone",
          publish_date: "2026-03-01",
          is_new: 1,
        },
      ],
    });
    assert.equal(data.unreadCount, 1);
    assert.equal(data.items[0]?.isNew, true);
    assert.match(data.summary, /NEW: Late checkout/);
  });
});

describe("summarizeTaskAttachments", () => {
  test("lists file names", () => {
    const data = summarizeTaskAttachments("te-1", [
      { name: "File-1", file_name: "shot.png", file_url: "/files/shot.png", is_private: 1 },
    ]);
    assert.equal(data.count, 1);
    assert.equal(data.files[0]?.fileName, "File-1");
    assert.match(data.summary, /shot\.png/);
  });
});
