import type { Presence } from "./types";

// ==================== Team Presence Strip - Pure Logic ====================
// Pure helpers for the Overview hero banner's avatar strip - kept separate
// from the component so the ordering/overflow rules are unit-testable
// without rendering React.

// Online first, then idle, then offline. Array.prototype.sort is stable in
// modern JS engines, so members already alphabetized by the backend keep
// that relative order within each presence group.
const PRESENCE_ORDER: Record<Presence, number> = {
  online: 0,
  idle: 1,
  offline: 2,
};

export function sortByPresence<T extends { presence: Presence }>(members: T[]): T[] {
  return [...members].sort((a, b) => PRESENCE_ORDER[a.presence] - PRESENCE_ORDER[b.presence]);
}

export interface VisibleSplit<T> {
  visible: T[];
  overflowCount: number;
}

// Caps the strip at `max` avatars, folding the rest into a single "+N"
// count rather than letting the banner grow unbounded.
export function splitVisible<T>(members: T[], max: number): VisibleSplit<T> {
  if (members.length <= max) {
    return { visible: members, overflowCount: 0 };
  }
  return { visible: members.slice(0, max), overflowCount: members.length - max };
}
