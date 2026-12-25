import { describe, expect, it } from "vitest";
import { formatDuration, PRESENCE_LABEL, SESSION_END_REASON_LABEL } from "./employeeActivity";

describe("formatDuration", () => {
  it("formats hours and minutes for a duration over an hour", () => {
    expect(formatDuration(3 * 3600 + 12 * 60)).toBe("3 س 12 د");
  });

  it("formats minutes only for a sub-hour duration", () => {
    expect(formatDuration(25 * 60)).toBe("25 د");
  });

  it("falls back to a friendly label for a sub-minute duration", () => {
    expect(formatDuration(30)).toBe("أقل من دقيقة");
  });

  it("never returns a negative duration", () => {
    expect(formatDuration(-100)).toBe("أقل من دقيقة");
  });
});

describe("presence/reason labels", () => {
  it("has an Arabic label for every presence state", () => {
    expect(Object.keys(PRESENCE_LABEL).sort()).toEqual(["idle", "offline", "online"]);
  });

  it("has an Arabic label for every session end reason", () => {
    expect(Object.keys(SESSION_END_REASON_LABEL).sort()).toEqual([
      "expired",
      "manual",
      "superseded",
    ]);
  });
});
