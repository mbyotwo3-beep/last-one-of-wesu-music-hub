import { describe, expect, it } from "vitest";
import {
  validateReport,
  isMissingModerationTable,
  filterBlockedArtists,
} from "../moderation-utils";

const ID = "123e4567-e89b-12d3-a456-426614174000";

describe("validateReport", () => {
  it("accepts a valid report and trims details", () => {
    expect(
      validateReport({ target_type: "song", target_id: ID, reason: "copyright", details: "  mine  " }),
    ).toEqual({ target_type: "song", target_id: ID, reason: "copyright", details: "mine" });
  });
  it("rejects unknown target, bad id and unknown reason", () => {
    expect(() => validateReport({ target_type: "comment", target_id: ID, reason: "other" })).toThrow();
    expect(() => validateReport({ target_type: "song", target_id: "nope", reason: "other" })).toThrow();
    expect(() => validateReport({ target_type: "song", target_id: ID, reason: "rude" })).toThrow();
  });
  it("caps details at 1000 chars and nulls empty details", () => {
    expect(
      validateReport({ target_type: "user", target_id: ID, reason: "other", details: "x".repeat(2000) })
        .details,
    ).toHaveLength(1000);
    expect(
      validateReport({ target_type: "user", target_id: ID, reason: "other", details: "   " }).details,
    ).toBeNull();
  });
});

describe("isMissingModerationTable", () => {
  it("detects missing-table errors only", () => {
    expect(isMissingModerationTable({ code: "42P01" })).toBe(true);
    expect(isMissingModerationTable({ code: "PGRST205" })).toBe(true);
    expect(
      isMissingModerationTable({ message: "Could not find the table 'public.user_blocks' in the schema cache" }),
    ).toBe(true);
    expect(isMissingModerationTable({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingModerationTable(null)).toBe(false);
  });
});

describe("filterBlockedArtists", () => {
  it("hides blocked artists' rows and keeps the rest", () => {
    const rows = [{ artist_id: "a" }, { artist_id: "b" }, { artist_id: null }];
    expect(filterBlockedArtists(rows, new Set(["a"]))).toEqual([{ artist_id: "b" }, { artist_id: null }]);
    expect(filterBlockedArtists(rows, new Set())).toEqual(rows);
    expect(
      filterBlockedArtists([{ id: "a" }, { id: "b" }], new Set(["b"]), true),
    ).toEqual([{ id: "a" }]);
  });
});
