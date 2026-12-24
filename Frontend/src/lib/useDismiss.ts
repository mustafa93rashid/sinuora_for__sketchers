import { useEffect, type RefObject } from "react";
// Closes an open popover/menu on an outside click or Escape - shared by
// DateRangePicker and the Orders table's row action menu.
export function useDismiss(
  ref:
    | RefObject<HTMLElement | null>
    | RefObject<HTMLElement | null>[],
  open: boolean,
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const refs = Array.isArray(ref) ? ref : [ref];
    const onClick = (e: MouseEvent) => {
      const inside = refs.some(
        (r) => r.current && r.current.contains(e.target as Node),
      );
      if (!inside) onDismiss();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, ref, onDismiss]);
}
