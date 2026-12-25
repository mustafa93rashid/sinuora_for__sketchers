import { describe, expect, it } from "vitest";
import { shouldSendHeartbeat, HEARTBEAT_INTERVAL_MS } from "./heartbeat";

describe("shouldSendHeartbeat", () => {
  it("skips when the tab is not visible, even with recent interaction", () => {
    expect(
      shouldSendHeartbeat({ visible: false, lastInteractionAt: Date.now(), now: Date.now() }),
    ).toBe(false);
  });

  it("skips when there has been no interaction yet", () => {
    expect(
      shouldSendHeartbeat({ visible: true, lastInteractionAt: null, now: Date.now() }),
    ).toBe(false);
  });

  it("sends when visible and interaction happened within the interval", () => {
    const now = 1_000_000;
    expect(
      shouldSendHeartbeat({
        visible: true,
        lastInteractionAt: now - 10_000,
        now,
        intervalMs: HEARTBEAT_INTERVAL_MS,
      }),
    ).toBe(true);
  });

  it("skips when the last interaction is older than the interval (genuine inactivity)", () => {
    const now = 1_000_000;
    expect(
      shouldSendHeartbeat({
        visible: true,
        lastInteractionAt: now - HEARTBEAT_INTERVAL_MS - 1,
        now,
        intervalMs: HEARTBEAT_INTERVAL_MS,
      }),
    ).toBe(false);
  });
});
