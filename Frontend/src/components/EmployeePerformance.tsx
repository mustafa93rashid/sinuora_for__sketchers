import { Crown, PackageCheck, Users } from "lucide-react";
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
        className={"w-[72px] h-[72px] rounded-full object-cover shrink-0 [border:1px_solid_var(--border)]"}
      />
    );
  }
  return (
    <span
      className={
        "avatar inline-flex items-center justify-center w-[72px] h-[72px] rounded-full bg-[#e8f1ef] text-primary font-[650] text-[26px] shrink-0"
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
  const barWidth = maxUnitsSold > 0 ? (employee.unitsSold / maxUnitsSold) * 100 : 0;
  return (
    <div
      className={
        "employee-card relative flex flex-col items-center text-center [border:1px_solid_var(--border)] rounded-[11px] [padding:20px_16px] bg-white"
      }
      style={isTop ? { borderColor: "#007478", boxShadow: "0 0 0 1px #007478" } : undefined}
    >
      {isTop && (
        <span
          className={
            "absolute top-[-11px] inline-flex items-center gap-[4px] bg-primary text-white text-[9.5px] font-semibold rounded-full [padding:4px_10px] shadow-[0_3px_8px_rgba(0,116,120,.35)]"
          }
        >
          <Crown size={11} /> الأكثر مبيعاً
        </span>
      )}
      <EmployeeAvatar fullName={employee.fullName} avatar={employee.avatar} />
      <strong className={"block text-[12.5px] mt-[11px] truncate max-w-full"} title={employee.fullName}>
        {employee.fullName}
      </strong>
      <span className={"text-[10px] text-[#8ca09a] mt-[2px]"}>
        {roleLabel(employee.role)}
      </span>
      <strong className={"block text-[26px] font-semibold text-[#234d4d] leading-[1.2] mt-[12px]"}>
        {employee.unitsSold}
      </strong>
      <span className={"text-[9.5px] text-[#748789]"}>القطع المباعة</span>
      <div
        className={
          "w-full h-[6px] bg-[#f0f3f3] rounded-[3px] overflow-hidden mt-[11px]"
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
          "w-full flex items-center justify-between gap-[8px] mt-[10px] text-[9.5px] text-[#748789]"
        }
      >
        <span className={"inline-flex items-center gap-[4px]"}>
          <PackageCheck size={11} /> {employee.deliveredOrders} طلب مسلّم
        </span>
        <span>{employee.percentage}%</span>
      </div>
    </div>
  );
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
        "employee-grid grid grid-cols-[repeat(auto-fill,_minmax(170px,_1fr))] gap-[16px] mt-[6px]"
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
