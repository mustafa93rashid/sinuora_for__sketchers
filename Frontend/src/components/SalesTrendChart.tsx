import { useState } from "react";
import { formatBaghdadDay } from "../lib/dateRange";

// ==================== Sales Trend Chart ====================
// A dependency-free SVG bar chart: a fixed-coordinate viewBox scales with
// its container (no ResizeObserver needed), gridlines/axis ticks rounded to
// clean numbers, and a per-bar hover/focus/tap tooltip showing the exact
// date and units sold - the mark itself is the hit target (no crosshair;
// that's a line-chart affordance), per this app's single-series bar chart.
//
// Mirrored for RTL: this app's existing flex-based bar chart (no
// flex-direction override) visually reverses under dir="rtl" - the first
// (oldest) day ends up on the right, the last (newest) on the left. Raw SVG
// geometry has no such auto-mirroring, so bar positions are computed
// right-to-left here to match that same, already-established convention
// instead of silently flipping it to read left-to-right.

const VB_WIDTH = 1000;
const VB_HEIGHT = 320;
const MARGIN = { top: 16, bottom: 30, insideEdge: 10, axisEdge: 46 };
const PLOT_WIDTH = VB_WIDTH - MARGIN.insideEdge - MARGIN.axisEdge;
const PLOT_HEIGHT = VB_HEIGHT - MARGIN.top - MARGIN.bottom;
const MAX_X_LABELS = 8;

function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const fraction = value / 10 ** exponent;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return niceFraction * 10 ** exponent;
}

function pickLabelIndices(count: number, maxLabels: number): Set<number> {
  if (count <= maxLabels) return new Set(Array.from({ length: count }, (_, i) => i));
  const step = Math.ceil(count / maxLabels);
  const indices = new Set<number>();
  for (let i = 0; i < count; i += step) indices.add(i);
  indices.add(count - 1);
  return indices;
}

export function SalesTrendChart({
  data,
  valueLabel,
}: {
  data: { date: string; value: number }[];
  valueLabel: string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const n = data.length;
  const max = Math.max(0, ...data.map((d) => d.value));
  const niceMax = niceCeil(max || 1);
  const gridSteps = [0, 0.25, 0.5, 0.75, 1];
  const labelIndices = pickLabelIndices(n, MAX_X_LABELS);

  const slotWidth = n > 0 ? PLOT_WIDTH / n : PLOT_WIDTH;
  const barWidth = Math.max(2, slotWidth * 0.55);

  // Right-to-left: index 0 (oldest) sits in the rightmost slot.
  const slotLeft = (i: number) => MARGIN.insideEdge + (n - 1 - i) * slotWidth;
  const barHeight = (value: number) =>
    niceMax > 0 ? (value / niceMax) * PLOT_HEIGHT : 0;

  const active = activeIndex !== null ? data[activeIndex] : null;
  const activeTooltip =
    active &&
    (() => {
      const h = barHeight(active.value);
      const centerX = slotLeft(activeIndex!) + slotWidth / 2;
      const topY = MARGIN.top + (PLOT_HEIGHT - h);
      return {
        leftPercent: (centerX / VB_WIDTH) * 100,
        topPercent: (topY / VB_HEIGHT) * 100,
        date: formatBaghdadDay(active.date),
        value: active.value,
      };
    })();

  if (n === 0) return null;

  return (
    <div className={"sales-trend-chart relative w-full"}>
      <svg
        viewBox={`0 0 ${VB_WIDTH} ${VB_HEIGHT}`}
        className={"w-full h-auto block"}
        role="img"
        aria-label={`${valueLabel} حسب اليوم: ${data
          .map((d) => `${d.date} ${d.value}`)
          .join(", ")}`}
      >
        {/* Gridlines + Y-axis tick labels */}
        {gridSteps.map((step) => {
          const y = MARGIN.top + PLOT_HEIGHT * (1 - step);
          const value = Math.round(niceMax * step);
          return (
            <g key={step}>
              <line
                x1={MARGIN.insideEdge}
                x2={VB_WIDTH - MARGIN.axisEdge + 6}
                y1={y}
                y2={y}
                stroke="#eef2f2"
                strokeWidth={1}
              />
              <text
                x={VB_WIDTH - MARGIN.axisEdge + 12}
                y={y}
                dominantBaseline="middle"
                textAnchor="start"
                fontSize={16}
                fill="#96a2a2"
              >
                {value.toLocaleString("en-US")}
              </text>
            </g>
          );
        })}
        {/* Bars */}
        {data.map((d, i) => {
          const h = barHeight(d.value);
          const x = slotLeft(i) + (slotWidth - barWidth) / 2;
          const y = MARGIN.top + (PLOT_HEIGHT - h);
          const isActive = activeIndex === i;
          return (
            <g
              key={d.date}
              tabIndex={0}
              role="button"
              aria-label={`${formatBaghdadDay(d.date)}: ${d.value} ${valueLabel}`}
              onPointerEnter={() => setActiveIndex(i)}
              onPointerLeave={() =>
                setActiveIndex((cur) => (cur === i ? null : cur))
              }
              onFocus={() => setActiveIndex(i)}
              onBlur={() => setActiveIndex((cur) => (cur === i ? null : cur))}
              onClick={() => setActiveIndex((cur) => (cur === i ? null : i))}
              className={"outline-none cursor-pointer"}
            >
              {/* Transparent full-slot hit target, bigger than the bar itself. */}
              <rect
                x={slotLeft(i)}
                y={MARGIN.top}
                width={slotWidth}
                height={PLOT_HEIGHT}
                fill="transparent"
              />
              <rect
                x={x}
                y={h > 0 ? y : y - 2}
                width={barWidth}
                height={Math.max(h, 2)}
                rx={4}
                className={"[transition:fill_.15s]"}
                fill={isActive ? "#005f63" : "var(--primary)"}
              />
              {labelIndices.has(i) && (
                <text
                  x={slotLeft(i) + slotWidth / 2}
                  y={VB_HEIGHT - MARGIN.bottom + 22}
                  textAnchor="middle"
                  fontSize={15}
                  fill="#96a2a2"
                >
                  {d.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {activeTooltip && (
        <div
          className={
            "chart-tooltip pointer-events-none absolute z-[5] bg-[#1d4a48] text-white rounded-[8px] [padding:7px_11px] text-center [box-shadow:0_8px_20px_#12353033] whitespace-nowrap"
          }
          style={{
            left: `${activeTooltip.leftPercent}%`,
            top: `${activeTooltip.topPercent}%`,
            transform: "translate(-50%, calc(-100% - 10px))",
          }}
        >
          <strong className={"block text-[13px] font-semibold leading-[1.2]"}>
            {activeTooltip.value.toLocaleString("en-US")} {valueLabel}
          </strong>
          <span className={"block text-[9.5px] text-white/75 mt-[2px]"}>
            {activeTooltip.date}
          </span>
        </div>
      )}
    </div>
  );
}
