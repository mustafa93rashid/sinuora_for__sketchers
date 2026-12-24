import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "../lib/utils";
import { useDismiss } from "../lib/useDismiss";
import {
  BAGHDAD_TIMEZONE_NOTE,
  RANGE_PRESETS,
  baghdadToday,
  compareDateStrings,
  formatRangeLabel,
  isFutureDate,
  isValidDateString,
  resolvePreset,
  type RangePreset,
  type DateRangeValue,
} from "../lib/dateRange";
// Re-exported for existing call sites that import it from here.
export type { DateRangeValue };
const WEEKDAY_LABELS = [
  "أحد",
  "اثنين",
  "ثلاثاء",
  "أربعاء",
  "خميس",
  "جمعة",
  "سبت",
];
const pad = (n: number) => String(n).padStart(2, "0");
const monthKey = (year: number, month: number) => `${year}-${pad(month + 1)}`;
const parseMonthKey = (key: string) => {
  const [year, month] = key.split("-").map(Number);
  return { year, month: month - 1 };
};
const shiftMonthKey = (key: string, delta: number) => {
  const { year, month } = parseMonthKey(key);
  const date = new Date(Date.UTC(year, month + delta, 1));
  return monthKey(date.getUTCFullYear(), date.getUTCMonth());
};
const MOBILE_BREAKPOINT = 768;
// Matches the `max-[768px]` breakpoint used throughout this component's
// desktop markup - this is the one place that same breakpoint has to be
// read from JS, to decide whether to render the mobile bottom sheet at all
// (a structural change, not just a style one, so CSS alone can't do it).
function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`).matches,
  );
  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`);
    const onChange = () => setIsMobile(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isMobile;
}
const monthName = (month: number) =>
  new Intl.DateTimeFormat("ar-IQ", {
    month: "long",
    timeZone: "Asia/Baghdad",
    numberingSystem: "latn",
    calendar: "gregory",
  }).format(new Date(Date.UTC(2000, month, 15, 12)));
const monthTitle = (key: string) => {
  const { year, month } = parseMonthKey(key);
  return `${monthName(month)} ${year}`;
};
function monthCells(key: string): (string | null)[] {
  const { year, month } = parseMonthKey(key);
  const startWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (string | null)[] = Array(startWeekday).fill(null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(`${year}-${pad(month + 1)}-${pad(day)}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}
function MonthGrid({
  monthKey: key,
  start,
  end,
  today,
  onPick,
  mobile = false,
}: {
  monthKey: string;
  start: string | null;
  end: string | null;
  today: string;
  onPick: (day: string) => void;
  mobile?: boolean;
}) {
  const cells = monthCells(key);
  return (
    <div className={"month-grid min-w-0"}>
      <p
        className={cn(
          "text-center font-semibold text-[#2c4b4b] mb-[10px]",
          mobile ? "text-[14px]" : "text-[12px]",
        )}
      >
        {monthTitle(key)}
      </p>
      <div
        className={cn(
          "grid grid-cols-7 text-center [&_span]:text-[#9aaaaa] [&_span]:[padding:4px_0]",
          mobile
            ? "gap-y-[6px] [&_span]:text-[11px]"
            : "gap-y-[2px] [&_span]:text-[9px]",
        )}
      >
        {WEEKDAY_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
        {cells.map((day, index) => {
          if (!day) return <span key={`blank-${index}`} />;
          const future = isFutureDate(day, today);
          const inRange = !!start && !!end && day >= start && day <= end;
          const isStart = day === start;
          const isEnd = day === end;
          const isToday = day === today;
          return (
            <button
              key={day}
              type="button"
              disabled={future}
              aria-label={day}
              aria-pressed={isStart || isEnd}
              aria-disabled={future}
              onClick={() => onPick(day)}
              className={cn(
                "day-cell rounded-[7px] [transition:background_.1s] disabled:opacity-30 disabled:cursor-not-allowed",
                mobile ? "h-[44px] text-[14px]" : "h-[30px] text-[11px]",
                inRange && !isStart && !isEnd && "bg-[#e5f2f0] text-[#1d4a48]",
                (isStart || isEnd) && "bg-primary text-white font-semibold",
                !inRange && !future && "[&:hover]:bg-[#f0f5f4]",
                isToday &&
                  !isStart &&
                  !isEnd &&
                  "[box-shadow:inset_0_0_0_1px_#007478]",
              )}
            >
              {Number(day.slice(8, 10))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
export function DateRangePicker({
  value,
  onApply,
}: {
  value: DateRangeValue;
  onApply: (next: DateRangeValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<RangePreset>(value.preset);
  const [start, setStart] = useState<string | null>(value.start);
  const [end, setEnd] = useState<string | null>(value.end);
  const [anchorMonth, setAnchorMonth] = useState(() =>
    monthKey(
      Number((value.start ?? baghdadToday()).slice(0, 4)),
      Number((value.start ?? baghdadToday()).slice(5, 7)) - 1,
    ),
  );
  const [selecting, setSelecting] = useState<"start" | "end">("start");
  const [error, setError] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const dismissRefs = useMemo(() => [containerRef, panelRef], []);
  const today = baghdadToday();
  // Locks background scroll while the mobile bottom sheet is open - without
  // this, iOS Safari fights between scrolling the page behind the sheet and
  // scrolling the sheet's own content.
  useEffect(() => {
    if (!isMobile || !open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMobile, open]);
  const resetDraft = () => {
    setPreset(value.preset);
    setStart(value.start);
    setEnd(value.end);
    setSelecting("start");
    setError("");
    if (value.start) {
      setAnchorMonth(
        monthKey(
          Number(value.start.slice(0, 4)),
          Number(value.start.slice(5, 7)) - 1,
        ),
      );
    }
  };
  useDismiss(dismissRefs, open, () => setOpen(false));
  function choosePreset(next: RangePreset) {
    const bounds = resolvePreset(next, { start, end });
    setPreset(next);
    setStart(bounds.start);
    setEnd(bounds.end);
    setSelecting("start");
    setError("");
    if (bounds.start) {
      setAnchorMonth(
        monthKey(
          Number(bounds.start.slice(0, 4)),
          Number(bounds.start.slice(5, 7)) - 1,
        ),
      );
    }
  }
  function pickDay(day: string) {
    setPreset("custom");
    setError("");
    if (selecting === "start") {
      setStart(day);
      setEnd(day);
      setSelecting("end");
    } else if (day < start!) {
      setEnd(start);
      setStart(day);
      setSelecting("start");
    } else {
      setEnd(day);
      setSelecting("start");
    }
  }
  function editField(which: "start" | "end", raw: string) {
    setPreset("custom");
    if (!raw) return;
    if (!isValidDateString(raw)) {
      setError("صيغة التاريخ غير صالحة");
      return;
    }
    if (isFutureDate(raw, today)) {
      setError("لا يمكن اختيار تاريخ مستقبلي");
      return;
    }
    setError("");
    if (which === "start") setStart(raw);
    else setEnd(raw);
  }
  function apply() {
    if (start && end && compareDateStrings(start, end) > 0) {
      setError("يجب أن يسبق تاريخ البداية تاريخ النهاية");
      return;
    }
    onApply({ preset, start, end });
    setOpen(false);
  }
  const label = formatRangeLabel(value.preset, value);
  return (
    <div className={"date-range-picker relative"} ref={containerRef}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          resetDraft();
          setOpen((v) => !v);
        }}
        className={
          "flex items-center gap-[9px] bg-white [border:1px_solid_#dfe7e7] rounded-[8px] [padding:10px_15px] text-[12px] font-semibold text-[#355052] min-h-[42px] [&:hover]:bg-[#f7faf9]"
        }
      >
        <Calendar size={16} className={"text-[#6b9b91]"} />
        {label}
      </button>
      {open && !isMobile && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="اختيار نطاق التاريخ"
          className={
            "date-range-panel absolute z-[60] top-[calc(100%+8px)] end-0 bg-white rounded-[12px] [border:1px_solid_#e5ebeb] [box-shadow:0_20px_60px_#12353022] flex w-[min(680px,_92vw)] overflow-hidden"
          }
        >
          <div
            className={
              "presets shrink-0 w-[150px] [border-inline-end:1px_solid_#eef2f2] [padding:14px_10px] flex flex-col gap-[2px]"
            }
          >
            {RANGE_PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => choosePreset(p.value)}
                className={cn(
                  "text-start text-[11px] rounded-[7px] [padding:9px_11px] whitespace-nowrap text-[#546e6e] [&:hover]:bg-[#f3f8f7]",
                  preset === p.value &&
                    "bg-[#edf6f4] text-primary font-semibold",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className={"calendar-area flex-1 min-w-0 [padding:14px_16px]"}>
            <div className={"flex items-center justify-between mb-[12px]"}>
              <button
                type="button"
                aria-label="الشهر السابق"
                onClick={() => setAnchorMonth((m) => shiftMonthKey(m, -1))}
                className={"[padding:6px] rounded-[6px] [&:hover]:bg-[#f3f8f7]"}
              >
                <ChevronRight size={16} />
              </button>
              <div className={"flex items-center gap-[10px]"}>
                <select
                  aria-label="الشهر"
                  value={parseMonthKey(anchorMonth).month}
                  onChange={(e) =>
                    setAnchorMonth(
                      monthKey(
                        parseMonthKey(anchorMonth).year,
                        Number(e.target.value),
                      ),
                    )
                  }
                  className={"text-[11px]"}
                >
                  {Array.from({ length: 12 }, (_, m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="السنة"
                  value={parseMonthKey(anchorMonth).year}
                  onChange={(e) =>
                    setAnchorMonth(
                      monthKey(
                        Number(e.target.value),
                        parseMonthKey(anchorMonth).month,
                      ),
                    )
                  }
                  className={"text-[11px]"}
                >
                  {Array.from(
                    { length: 8 },
                    (_, i) => Number(today.slice(0, 4)) - i,
                  ).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                aria-label="الشهر التالي"
                onClick={() => setAnchorMonth((m) => shiftMonthKey(m, 1))}
                className={"[padding:6px] rounded-[6px] [&:hover]:bg-[#f3f8f7]"}
              >
                <ChevronLeft size={16} />
              </button>
            </div>
            <div className={"grid grid-cols-2 gap-[20px]"}>
              <MonthGrid
                monthKey={anchorMonth}
                start={start}
                end={end}
                today={today}
                onPick={pickDay}
              />
              <MonthGrid
                monthKey={shiftMonthKey(anchorMonth, 1)}
                start={start}
                end={end}
                today={today}
                onPick={pickDay}
              />
            </div>
            <div
              className={
                "fields flex items-center gap-[10px] mt-[16px] [&_input]:text-[11px] [&_input]:flex-1 [&_label]:flex-1 [&_label]:flex [&_label]:flex-col [&_label]:gap-[5px] [&_label]:text-[10px] [&_label]:text-[#7a908d]"
              }
            >
              <label>
                من تاريخ
                <input
                  type="date"
                  value={start ?? ""}
                  max={today}
                  onChange={(e) => editField("start", e.target.value)}
                />
              </label>
              <label>
                إلى تاريخ
                <input
                  type="date"
                  value={end ?? ""}
                  max={today}
                  onChange={(e) => editField("end", e.target.value)}
                />
              </label>
            </div>
            {error && (
              <p className={"text-[10px] text-[#a24b43] mt-[8px]"} role="alert">
                {error}
              </p>
            )}
            <p className={"text-[9px] text-[#9aaaaa] mt-[10px]"}>
              {BAGHDAD_TIMEZONE_NOTE}
            </p>
            <div
              className={
                "actions flex items-center justify-end gap-[8px] mt-[14px]"
              }
            >
              <button
                type="button"
                onClick={() => setOpen(false)}
                className={
                  "text-[11px] font-semibold text-[#607c7e] bg-white [border:1px_solid_#dfe7e7] rounded-[7px] [padding:9px_16px] [&:hover]:bg-[#f7faf9]"
                }
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={apply}
                className={
                  "text-[11px] font-semibold text-white bg-primary rounded-[7px] [padding:9px_16px] [&:hover]:bg-[#005f63]"
                }
              >
                تطبيق
              </button>
            </div>
          </div>
        </div>
      )}
      {open &&
        isMobile &&
        createPortal(
          <div
            className={
              "date-range-backdrop fixed inset-0 z-[100] bg-black/40 flex items-end justify-center"
            }
            onMouseDown={() => setOpen(false)}
          >
            <div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="اختيار نطاق التاريخ"
              onMouseDown={(e) => e.stopPropagation()}
              className={
                "date-range-sheet relative w-full max-h-[88dvh] bg-white rounded-t-[18px] flex flex-col overflow-hidden [box-shadow:0_-10px_40px_#12353033]"
              }
            >
              <div
                className={
                  "relative shrink-0 flex items-center justify-between [padding:16px_16px_8px]"
                }
              >
                <span
                  aria-hidden="true"
                  className={
                    "absolute start-1/2 top-[7px] w-[36px] h-[4px] rounded-full bg-[#dfe7e7] -translate-x-1/2"
                  }
                />
                <p className={"text-[13px] font-semibold text-[#2c4b4b]"}>
                  اختيار نطاق التاريخ
                </p>
                <button
                  type="button"
                  aria-label="إغلاق"
                  onClick={() => setOpen(false)}
                  className={
                    "[padding:8px] rounded-full [&:hover]:bg-[#f3f8f7]"
                  }
                >
                  <X size={18} className={"text-[#607c7e]"} />
                </button>
              </div>
              <div
                className={
                  "flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] [padding:0_16px]"
                }
              >
                <div
                  className={
                    "flex flex-wrap gap-[8px] [padding-block:10px]"
                  }
                >
                  {RANGE_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => choosePreset(p.value)}
                      className={cn(
                        "text-[12px] font-medium rounded-full [border:1px_solid_#dfe7e7] [padding:9px_14px] min-h-[38px] text-[#546e6e]",
                        preset === p.value &&
                          "bg-primary text-white border-transparent font-semibold",
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div
                  className={
                    "flex items-center justify-between mt-[4px] mb-[12px]"
                  }
                >
                  <button
                    type="button"
                    aria-label="الشهر السابق"
                    onClick={() => setAnchorMonth((m) => shiftMonthKey(m, -1))}
                    className={
                      "[padding:13px] rounded-full [&:hover]:bg-[#f3f8f7] [&:active]:bg-[#e5f2f0]"
                    }
                  >
                    <ChevronRight size={18} />
                  </button>
                  <div className={"flex items-center gap-[8px]"}>
                    <select
                      aria-label="الشهر"
                      value={parseMonthKey(anchorMonth).month}
                      onChange={(e) =>
                        setAnchorMonth(
                          monthKey(
                            parseMonthKey(anchorMonth).year,
                            Number(e.target.value),
                          ),
                        )
                      }
                      className={"text-[13px] [padding:4px]"}
                    >
                      {Array.from({ length: 12 }, (_, m) => (
                        <option key={m} value={m}>
                          {monthName(m)}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="السنة"
                      value={parseMonthKey(anchorMonth).year}
                      onChange={(e) =>
                        setAnchorMonth(
                          monthKey(
                            Number(e.target.value),
                            parseMonthKey(anchorMonth).month,
                          ),
                        )
                      }
                      className={"text-[13px] [padding:4px]"}
                    >
                      {Array.from(
                        { length: 8 },
                        (_, i) => Number(today.slice(0, 4)) - i,
                      ).map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    aria-label="الشهر التالي"
                    onClick={() => setAnchorMonth((m) => shiftMonthKey(m, 1))}
                    className={
                      "[padding:13px] rounded-full [&:hover]:bg-[#f3f8f7] [&:active]:bg-[#e5f2f0]"
                    }
                  >
                    <ChevronLeft size={18} />
                  </button>
                </div>
                <MonthGrid
                  monthKey={anchorMonth}
                  start={start}
                  end={end}
                  today={today}
                  onPick={pickDay}
                  mobile
                />
                <div
                  className={
                    "fields flex flex-col gap-[10px] mt-[18px] [&_input]:text-[13px] [&_input]:w-full [&_input]:[padding:9px_10px] [&_input]:rounded-[8px] [&_input]:[border:1px_solid_#dfe7e7] [&_label]:flex [&_label]:flex-col [&_label]:gap-[6px] [&_label]:text-[11px] [&_label]:text-[#7a908d]"
                  }
                >
                  <label>
                    من تاريخ
                    <input
                      type="date"
                      value={start ?? ""}
                      max={today}
                      onChange={(e) => editField("start", e.target.value)}
                    />
                  </label>
                  <label>
                    إلى تاريخ
                    <input
                      type="date"
                      value={end ?? ""}
                      max={today}
                      onChange={(e) => editField("end", e.target.value)}
                    />
                  </label>
                </div>
                {error && (
                  <p
                    className={"text-[11px] text-[#a24b43] mt-[8px]"}
                    role="alert"
                  >
                    {error}
                  </p>
                )}
                <p className={"text-[10px] text-[#9aaaaa] mt-[10px] mb-[4px]"}>
                  {BAGHDAD_TIMEZONE_NOTE}
                </p>
              </div>
              <div
                className={
                  "shrink-0 flex items-center justify-end gap-[10px] [border-top:1px_solid_#eef2f2] [padding:12px_16px]"
                }
                style={{
                  paddingBottom: "calc(12px + env(safe-area-inset-bottom))",
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className={
                    "flex-1 text-[13px] font-semibold text-[#607c7e] bg-white [border:1px_solid_#dfe7e7] rounded-[9px] min-h-[44px] [&:hover]:bg-[#f7faf9]"
                  }
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={apply}
                  className={
                    "flex-1 text-[13px] font-semibold text-white bg-primary rounded-[9px] min-h-[44px] [&:hover]:bg-[#005f63]"
                  }
                >
                  تطبيق
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
