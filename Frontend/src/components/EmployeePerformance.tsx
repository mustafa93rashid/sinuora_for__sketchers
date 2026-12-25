import { Trophy, PackageCheck, Undo2, Users } from "lucide-react";
import { roleLabel } from "../lib/utils";
import type { EmployeePerformanceEntry } from "../lib/types";

// ==================== Employee Sales Performance Cards ====================
// One card per employee on the full roster (every role, zero-sales
// employees included - the Backend already guarantees this), ranked by net
// units sold descending. Admin-only data; Overview.tsx only renders this
// component when the Backend actually returned a non-null payload.

function initials(fullName: string) {
  return fullName[0] ?? "؟";
}

function EmployeeAvatar({
  fullName,
  avatar,
}: {
  fullName: string;
  avatar: string | null;
}) {
  if (avatar) {
    return (
      <img
        src={avatar}
        alt=""
        className={
          "w-[82px] h-[82px] rounded-full object-cover shrink-0 [border:2px_solid_white] [box-shadow:0_0_0_1px_var(--border)]"
        }
      />
    );
  }
  return (
    <span
      className={
        "avatar inline-flex items-center justify-center w-[82px] h-[82px] rounded-full bg-[#e8f1ef] text-primary font-[650] text-[28px] shrink-0 [border:2px_solid_white] [box-shadow:0_0_0_1px_var(--border)]"
      }
    >
      {initials(fullName)}
    </span>
  );
}

function EmployeeCard({
  employee,
  isTop,
  maxUnitsSold,
}: {
  employee: EmployeePerformanceEntry;
  isTop: boolean;
  maxUnitsSold: number;
}) {
  const barWidth =
    maxUnitsSold > 0 ? (employee.unitsSold / maxUnitsSold) * 100 : 0;
  return (
    <div
      className={cnCard(isTop)}
      style={
        isTop
          ? {
              borderColor: "#d8a63e",
              boxShadow: "0 0 0 1px #d8a63e, 0 10px 24px #d8a63e1f",
            }
          : undefined
      }
    >
      {isTop && (
        <span
          className={
            "absolute top-[-11px] inline-flex items-center gap-[4px] bg-[#d8a63e] text-white text-[9.5px] font-semibold rounded-full [padding:4px_10px] shadow-[0_3px_8px_rgba(216,166,62,.4)]"
          }
        >
          <Trophy size={11} /> الأكثر مبيعاً
        </span>
      )}
      <EmployeeAvatar fullName={employee.fullName} avatar={employee.avatar} />
      <strong
        className={"block text-[12.5px] font-semibold mt-[12px] truncate max-w-full"}
        title={employee.fullName}
      >
        {employee.fullName}
      </strong>
      <span
        className={
          "inline-block text-[9px] font-semibold text-[#466a66] bg-[#edf6f4] rounded-full [padding:3px_10px] mt-[6px]"
        }
      >
        {roleLabel(employee.role)}
      </span>
      <strong
        className={
          "block text-[27px] font-bold text-[#234d4d] leading-[1.2] mt-[14px] tracking-[-.6px]"
        }
      >
        {employee.unitsSold}
      </strong>
      <span className={"text-[9.5px] text-[#748789]"}>قطعة مباعة (صافي)</span>
      <div
        className={
          "w-full h-[6px] bg-[#f0f3f3] rounded-[3px] overflow-hidden mt-[13px]"
        }
        role="progressbar"
        aria-valuenow={employee.percentage}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`نسبة المساهمة في المبيعات: ${employee.percentage}%`}
      >
        <span
          className={"block h-full bg-primary rounded-[3px]"}
          style={{ width: `${barWidth}%` }}
        />
      </div>
      <div
        className={
          "w-full flex items-center justify-between gap-[8px] mt-[8px] text-[9.5px] text-[#96a2a2]"
        }
      >
        <span>مساهمة في المبيعات</span>
        <strong className={"text-[#234d4d] font-semibold"}>
          {employee.percentage}%
        </strong>
      </div>
      <div
        className={
          "w-full grid grid-cols-2 gap-[8px] mt-[12px] [padding-top:12px] [border-top:1px_solid_#f0f3f3]"
        }
      >
        <div
          className={
            "flex flex-col items-center gap-[2px] text-[#546e6e]"
          }
        >
          <span className={"inline-flex items-center gap-[4px] text-[9.5px] text-[#8ca09a]"}>
            <PackageCheck size={11} /> طلبات مسلّمة
          </span>
          <strong className={"text-[13px] font-semibold"}>
            {employee.deliveredOrders}
          </strong>
        </div>
        <div
          className={
            "flex flex-col items-center gap-[2px] text-[#a24b43]"
          }
        >
          <span className={"inline-flex items-center gap-[4px] text-[9.5px] text-[#c08782]"}>
            <Undo2 size={11} /> قطع مرتجعة
          </span>
          <strong className={"text-[13px] font-semibold"}>
            {employee.returnedUnits}
          </strong>
        </div>
      </div>
    </div>
  );
}

function cnCard(isTop: boolean) {
  return [
    "employee-card relative flex flex-col items-center text-center",
    "[border:1px_solid_var(--border)] rounded-[13px] [padding:22px_18px_18px] bg-white",
    "[box-shadow:0_2px_10px_#12353006]",
    isTop ? "mt-[11px]" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function EmployeePerformanceGrid({
  employees,
}: {
  employees: EmployeePerformanceEntry[];
}) {
  if (!employees.length) {
    return (
      <div
        className={
          "state-block flex flex-col items-center text-center gap-[8px] [padding:30px_10px] text-[#8ca09a]"
        }
      >
        <Users size={26} />
        <p className={"text-[11.5px]"}>لا يوجد موظفون لعرض أدائهم بعد.</p>
      </div>
    );
  }
  const maxUnitsSold = Math.max(1, ...employees.map((e) => e.unitsSold));
  const topId = employees[0]?.unitsSold ? employees[0]._id : null;
  return (
    <div
      className={
        "employee-grid grid grid-cols-1 min-[768px]:grid-cols-2 min-[1200px]:grid-cols-4 gap-[16px] mt-[6px]"
      }
    >
      {employees.map((employee) => (
        <EmployeeCard
          key={employee._id}
          employee={employee}
          isTop={employee._id === topId}
          maxUnitsSold={maxUnitsSold}
        />
      ))}
    </div>
  );
}
