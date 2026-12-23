import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MapPin } from "lucide-react";
import { IRAQ_GOVERNORATE_SHAPES, IRAQ_MAP_VIEWBOX, HALABJA_MARKER } from "../lib/iraqGeo";
import { heatColor, heatTextColor, HEAT_COLORS, HEAT_LEGEND } from "../lib/governorateHeat";
import type { GovernorateOrderStats } from "../lib/types";
import type { DateRangeValue } from "./DateRangePicker";
import { query } from "../lib/api";

// ==================== Iraq Orders Distribution Map ====================
// Renders the 18 governorates geoBoundaries (CC0) has a published boundary
// for as real, projected SVG polygons (see src/lib/iraqGeo.ts for the
// projection + attribution). Halabja - Iraq's 19th governorate, split from
// Sulaymaniyah by law in April 2025 - has no published boundary anywhere
// yet, so it is drawn as an accurately-geocoded point marker instead of a
// fabricated polygon.

type TooltipState = {
  stats: GovernorateOrderStats;
  x: number;
  y: number;
};

function statsFor(governorates: GovernorateOrderStats[], name: string): GovernorateOrderStats {
  return (
    governorates.find((g) => g.governorate === name) ?? {
      governorate: name,
      totalOrders: 0,
      deliveredOrders: 0,
      cancelledOrders: 0,
      returnedOrders: 0,
      percentage: 0,
    }
  );
}

export function IraqOrdersMap({
  governorates,
  dateRange,
}: {
  governorates: GovernorateOrderStats[];
  dateRange: DateRangeValue;
}) {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const maxOrders = Math.max(1, ...governorates.map((g) => g.totalOrders));
  const halabja = statsFor(governorates, HALABJA_MARKER.name);

  function showTooltip(stats: GovernorateOrderStats, event: React.MouseEvent) {
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    setTooltip({
      stats,
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    });
  }

  function goToOrders(governorate: string) {
    const params: Record<string, string | undefined> = { governorate, range: dateRange.preset };
    if (dateRange.preset === "custom" && dateRange.start && dateRange.end) {
      params.start = dateRange.start;
      params.end = dateRange.end;
    }
    navigate(`/orders${query(params)}`);
  }

  return (
    <div className={"iraq-map-wrap relative"} ref={containerRef}>
      <svg
        viewBox={IRAQ_MAP_VIEWBOX}
        className={"w-full h-auto max-h-[520px] [&_path]:[transition:filter_.12s] [&_path:hover]:[filter:brightness(1.08)] [&_circle:hover]:[filter:brightness(1.08)]"}
        role="group"
        aria-label="خريطة توزيع الطلبات على محافظات العراق"
      >
        {IRAQ_GOVERNORATE_SHAPES.map((shape) => {
          const stats = statsFor(governorates, shape.name);
          return (
            <g key={shape.name}>
              <path
                d={shape.path}
                fill={heatColor(stats.totalOrders, maxOrders)}
                stroke="#ffffff"
                strokeWidth={1.4}
                strokeLinejoin="round"
                role="button"
                tabIndex={0}
                aria-label={`${shape.name}: ${stats.totalOrders} طلب`}
                className={"cursor-pointer outline-none [&:focus-visible]:[filter:brightness(1.1)]"}
                onMouseMove={(e) => showTooltip(stats, e)}
                onMouseLeave={() => setTooltip(null)}
                onClick={() => goToOrders(shape.name)}
                onKeyDown={(e) => e.key === "Enter" && goToOrders(shape.name)}
              >
                <title>{shape.name}</title>
              </path>
              <text
                x={shape.cx}
                y={shape.cy - 5}
                textAnchor="middle"
                className={"pointer-events-none select-none"}
                fontSize={8}
                fill={heatTextColor(stats.totalOrders, maxOrders)}
              >
                {shape.name}
              </text>
              <text
                x={shape.cx}
                y={shape.cy + 8}
                textAnchor="middle"
                className={"pointer-events-none select-none font-semibold"}
                fontSize={11}
                fill={heatTextColor(stats.totalOrders, maxOrders)}
              >
                {stats.totalOrders}
              </text>
            </g>
          );
        })}
        {/* Halabja - no published boundary (see module comment above); an
            accurately-placed point marker instead of a fabricated shape. */}
        <g>
          <circle
            cx={HALABJA_MARKER.cx}
            cy={HALABJA_MARKER.cy}
            r={7}
            fill={heatColor(halabja.totalOrders, maxOrders)}
            stroke="#ffffff"
            strokeWidth={1.4}
            role="button"
            tabIndex={0}
            aria-label={`${HALABJA_MARKER.name}: ${halabja.totalOrders} طلب`}
            className={"cursor-pointer outline-none [&:focus-visible]:[filter:brightness(1.1)]"}
            onMouseMove={(e) => showTooltip(halabja, e)}
            onMouseLeave={() => setTooltip(null)}
            onClick={() => goToOrders(HALABJA_MARKER.name)}
            onKeyDown={(e) => e.key === "Enter" && goToOrders(HALABJA_MARKER.name)}
          >
            <title>{HALABJA_MARKER.name}</title>
          </circle>
          <text
            x={HALABJA_MARKER.cx + 11}
            y={HALABJA_MARKER.cy + 3}
            fontSize={8}
            className={"pointer-events-none select-none"}
            fill="#466a66"
          >
            {HALABJA_MARKER.name} ({halabja.totalOrders})
          </text>
        </g>
      </svg>
      {tooltip && (
        <div
          role="tooltip"
          className={
            "map-tooltip absolute z-10 pointer-events-none bg-[#1d2f30] text-white rounded-[8px] [padding:10px_12px] text-[10.5px] leading-[1.7] shadow-[0_8px_22px_rgba(10,25,25,.25)] min-w-[150px] [transform:translate(-50%,-115%)]"
          }
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <strong className={"block text-[11.5px] mb-[4px]"}>{tooltip.stats.governorate}</strong>
          <div className={"flex justify-between gap-[10px]"}>
            <span>إجمالي الطلبات</span>
            <span className={"font-semibold"}>{tooltip.stats.totalOrders}</span>
          </div>
          <div className={"flex justify-between gap-[10px]"}>
            <span>تم التسليم</span>
            <span className={"font-semibold"}>{tooltip.stats.deliveredOrders}</span>
          </div>
          <div className={"flex justify-between gap-[10px]"}>
            <span>ملغاة</span>
            <span className={"font-semibold"}>{tooltip.stats.cancelledOrders}</span>
          </div>
          <div className={"flex justify-between gap-[10px]"}>
            <span>مرتجعة</span>
            <span className={"font-semibold"}>{tooltip.stats.returnedOrders}</span>
          </div>
          <div className={"flex justify-between gap-[10px] mt-[3px] pt-[3px] [border-top:1px_solid_rgba(255,255,255,.15)]"}>
            <span>نسبة من الإجمالي</span>
            <span className={"font-semibold"}>{tooltip.stats.percentage}%</span>
          </div>
        </div>
      )}
      <div
        className={
          "map-legend flex flex-wrap items-center gap-[14px] mt-[12px] text-[10px] text-[#546e6e] [&>span]:flex [&>span]:items-center [&>span]:gap-[6px]"
        }
      >
        <span className={"text-[#8ca09a]"}>
          <MapPin size={12} /> شدة اللون حسب عدد الطلبات:
        </span>
        {HEAT_LEGEND.map((entry) => (
          <span key={entry.bucket}>
            <i
              className={"inline-block w-[12px] h-[12px] rounded-[3px] [border:1px_solid_var(--border)]"}
              style={{ backgroundColor: HEAT_COLORS[entry.bucket] }}
            />
            {entry.label}
          </span>
        ))}
      </div>
    </div>
  );
}
