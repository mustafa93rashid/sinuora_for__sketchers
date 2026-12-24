import type { ReactNode } from "react";
import { Empty } from "./ui";

// ==================== Best-Selling Rank List ====================
// Shared shape for the three "Best Selling" cards (models/colors/sizes) -
// only the leading visual (product image, color swatch, size badge)
// differs per card; rank, label, units sold, percentage and the progress
// bar are identical across all three, so they're built once here.

export interface SalesRankRow {
  key: string;
  leading: ReactNode;
  label: string;
  sub?: string;
  value: number;
  percentage: number;
}

export function SalesRankList({
  rows,
  emptyLabel,
}: {
  rows: SalesRankRow[];
  emptyLabel: string;
}) {
  if (!rows.length) {
    return (
      <Empty
        title={`لا توجد بيانات عن ${emptyLabel} حتى الآن`}
        description="لم يُباع شيء خلال هذه الفترة."
      />
    );
  }
  return (
    <ol className={"sales-rank-list flex flex-col gap-[14px]"}>
      {rows.map((row, index) => (
        <li
          key={row.key}
          className={"flex items-center gap-[11px]"}
        >
          <span
            className={
              "rank-badge shrink-0 w-[18px] h-[18px] rounded-full flex items-center justify-center text-[9.5px] font-bold"
            }
            style={
              index === 0
                ? { background: "#d8a63e", color: "#fff" }
                : { background: "#eef2f2", color: "#8ca09a" }
            }
          >
            {index + 1}
          </span>
          {row.leading}
          <div className={"min-w-0 flex-1"}>
            <div className={"flex items-center justify-between gap-[8px]"}>
              <span
                className={"text-[11.5px] font-medium text-[#355052] truncate"}
                title={row.label}
              >
                {row.label}
              </span>
              <span
                className={
                  "shrink-0 text-[10.5px] font-semibold text-[#234d4d] tabular-nums"
                }
              >
                {row.value.toLocaleString("en-US")}
              </span>
            </div>
            {row.sub && (
              <span className={"block text-[9px] text-[#92a09f] truncate"}>
                {row.sub}
              </span>
            )}
            <div
              className={
                "flex items-center gap-[8px] mt-[6px]"
              }
            >
              <span
                className={
                  "flex-1 h-[6px] bg-[#f0f3f3] rounded-[3px] overflow-hidden"
                }
                role="progressbar"
                aria-valuenow={row.percentage}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span
                  className={"block h-full bg-primary rounded-[3px]"}
                  style={{ width: `${Math.min(100, row.percentage)}%` }}
                />
              </span>
              <span
                className={
                  "w-[34px] shrink-0 text-[9.5px] text-[#96a2a2] tabular-nums"
                }
              >
                {row.percentage.toFixed(1)}%
              </span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
