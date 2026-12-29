import { describe, expect, it } from "vitest";
import { sortByPresence, splitVisible } from "./teamPresence";

describe("sortByPresence", () => {
  it("orders online before idle before offline", () => {
    const members = [
      { id: "a", presence: "offline" as const },
      { id: "b", presence: "online" as const },
      { id: "c", presence: "idle" as const },
    ];
    expect(sortByPresence(members).map((m) => m.id)).toEqual(["b", "c", "a"]);
  });

  it("keeps the original relative order within the same presence group", () => {
    const members = [
      { id: "a", presence: "online" as const },
      { id: "b", presence: "offline" as const },
      { id: "c", presence: "online" as const },
    ];
    expect(sortByPresence(members).map((m) => m.id)).toEqual(["a", "c", "b"]);
  });

  it("does not mutate the input array", () => {
    const members = [
      { id: "a", presence: "offline" as const },
      { id: "b", presence: "online" as const },
    ];
    sortByPresence(members);
    expect(members.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("handles an empty list", () => {
    expect(sortByPresence([])).toEqual([]);
  });
});

describe("splitVisible", () => {
  it("returns everything with no overflow when under the cap", () => {
    const members = [1, 2, 3];
    expect(splitVisible(members, 8)).toEqual({ visible: [1, 2, 3], overflowCount: 0 });
  });

  it("returns everything with no overflow when exactly at the cap", () => {
    const members = [1, 2, 3];
    expect(splitVisible(members, 3)).toEqual({ visible: [1, 2, 3], overflowCount: 0 });
  });

  it("caps the visible list and reports the remainder when over the cap", () => {
    const members = [1, 2, 3, 4, 5];
    expect(splitVisible(members, 3)).toEqual({ visible: [1, 2, 3], overflowCount: 2 });
  });

  it("handles an empty list", () => {
    expect(splitVisible([], 8)).toEqual({ visible: [], overflowCount: 0 });
  });
});
