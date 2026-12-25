import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Trophy,
  Package,
  PackageCheck,
  Undo2,
  Users,
  IdCard,
  LogIn,
  LogOut,
  Timer,
  Activity,
  History,
} from "lucide-react";
import { api } from "../lib/api";
import { cn, roleLabel, dateTime } from "../lib/utils";
import {
  PRESENCE_LABEL,
  SESSION_END_REASON_LABEL,
  formatDuration,
} from "../lib/employeeActivity";
import { Modal, Loading, ErrorBox } from "./ui";
import type {
  EmployeePerformanceEntry,
  EmployeeSessionDetail,
  Presence,
} from "../lib/types";

// ==================== Employee ID Badge Cards ====================
// One premium, physical-ID-badge-styled card per employee on the full
// roster (every role, zero-sales employees included - the Backend already
// guarantees this), ranked by net units sold descending. Admin-only data;
// Overview.tsx only renders this component when the Backend actually
// returned a non-null payload. Units sold/completed orders here stay
// synced to the Overview page's global date filter exactly like before -
// only the modal (opened by clicking a card) reads all-time figures and
// real session/activity history.

function initials(fullName: string) {
  return fullName[0] ?? "؟";
}

const PRESENCE_DOT_CLASS: Record<Presence, string> = {
  online: "bg-[#1f9d6c]",
  idle: "bg-[#d8a63e]",
  offline: "bg-[#c3cccb]",
};

function PresenceDot({
  presence,
  className,
}: {
  presence: Presence;
  className?: string;
}) {
  return (
    <span
      className={cn("relative inline-flex items-center justify-center", className)}
      role="status"
      aria-label={PRESENCE_LABEL[presence]}
      title={PRESENCE_LABEL[presence]}
    >
      {presence === "online" && (
        <span
          className={cn(
            "absolute inline-flex w-full h-full rounded-full opacity-60 animate-ping",
            PRESENCE_DOT_CLASS[presence],
          )}
          aria-hidden="true"
        />
      )}
      <span
        className={cn(
          "relative w-[10px] h-[10px] rounded-full [border:2px_solid_white] [box-shadow:0_0_0_1px_#dfe7e5]",
          PRESENCE_DOT_CLASS[presence],
        )}
        aria-hidden="true"
      />
    </span>
  );
}

function EmployeeAvatar({
  fullName,
  avatar,
  size = 76,
}: {
  fullName: string;
  avatar: string | null;
  size?: number;
}) {
  const style = { width: size, height: size };
  if (avatar) {
    return (
      <img
        src={avatar}
        alt=""
        style={style}
        className={
          "rounded-full object-cover shrink-0 [border:3px_solid_white] [box-shadow:0_0_0_1px_var(--border),0_6px_16px_#0074781a]"
        }
      />
    );
  }
  return (
    <span
      style={style}
      className={
        "inline-flex items-center justify-center rounded-full bg-[#e8f1ef] text-primary font-[650] text-[26px] shrink-0 [border:3px_solid_white] [box-shadow:0_0_0_1px_var(--border),0_6px_16px_#0074781a]"
      }
    >
      {initials(fullName)}
    </span>
  );
}

function badgeCardClass(isTop: boolean) {
  return cn(
    "employee-badge relative flex flex-col items-center text-center overflow-hidden",
    "bg-gradient-to-b from-white/90 to-[#eef7f6]/75 backdrop-blur-[6px]",
    "[border:1px_solid_#ffffffa6] rounded-[18px] [box-shadow:0_1px_0_#ffffff_inset,0_10px_28px_#0074780f]",
    "[transition:transform_.2s,box-shadow_.2s] hover:[transform:translateY(-3px)] hover:[box-shadow:0_16px_34px_#00747822]",
    "cursor-pointer text-start w-full",
    isTop ? "mt-[11px]" : "",
  );
}

function EmployeeBadgeCard({
  employee,
  isTop,
  onOpen,
}: {
  employee: EmployeePerformanceEntry;
  isTop: boolean;
  onOpen: () => void;
}) {
  return (
    <button type="button" className={badgeCardClass(isTop)} onClick={onOpen}>
      {isTop && (
        <span
          className={
            "absolute top-[-11px] inline-flex items-center gap-[4px] bg-[#d8a63e] text-white text-[9.5px] font-semibold rounded-full [padding:4px_10px] shadow-[0_3px_8px_rgba(216,166,62,.4)] z-[1]"
          }
        >
          <Trophy size={11} /> الأكثر مبيعاً
        </span>
      )}
      <div
        className={
          "badge-strip w-full flex items-center justify-center [padding:12px_14px_10px] bg-gradient-to-l from-primary/10 via-primary/[0.04] to-transparent [border-bottom:1px_dashed_#00747833]"
        }
      >
        <img
          src="/sinuora-logo.png"
          alt="Sinuora"
          className={"h-[15px] object-contain opacity-90"}
        />
      </div>
      <div className={"flex flex-col items-center [padding:16px_18px_18px] w-full"}>
        <div className={"relative"}>
          <EmployeeAvatar fullName={employee.fullName} avatar={employee.avatar} />
          <PresenceDot
            presence={employee.presence}
            className={"absolute end-[1px] bottom-[1px]"}
          />
        </div>
        <strong
          className={"block text-[13px] font-semibold mt-[12px] truncate max-w-full"}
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
        <span
          className={
            "inline-flex items-center gap-[4px] text-[9.5px] font-semibold text-[#6b9b91] mt-[7px] [letter-spacing:.3px]"
          }
        >
          <IdCard size={11} /> {employee.employeeId ?? "—"}
        </span>
        <div
          className={
            "w-full grid grid-cols-2 gap-[8px] mt-[14px] [padding-top:13px] [border-top:1px_dashed_#00747833]"
          }
        >
          <div className={"flex flex-col items-center gap-[2px] text-[#546e6e]"}>
            <span
              className={
                "inline-flex items-center gap-[4px] text-[9.5px] text-[#8ca09a]"
              }
            >
              <Package size={11} /> قطعة مباعة
            </span>
            <strong className={"text-[15px] font-bold text-[#234d4d]"}>
              {employee.unitsSold}
            </strong>
          </div>
          <div className={"flex flex-col items-center gap-[2px] text-[#546e6e]"}>
            <span
              className={
                "inline-flex items-center gap-[4px] text-[9.5px] text-[#8ca09a]"
              }
            >
              <PackageCheck size={11} /> طلب مكتمل
            </span>
            <strong className={"text-[15px] font-bold text-[#234d4d]"}>
              {employee.deliveredOrders}
            </strong>
          </div>
        </div>
      </div>
    </button>
  );
}

// ==================== Session History Row ====================

function SessionRow({
  session,
}: {
  session: EmployeeSessionDetail["recentSessions"][number];
}) {
  return (
    <div
      className={
        "session-row grid grid-cols-[1fr_1fr_auto] gap-[10px] items-center [padding:10px_0] [border-bottom:1px_solid_#f0f3f3] text-[10.5px] last:[border-bottom:0]"
      }
    >
      <div>
        <span className={"block text-[#92a09f] text-[9px]"}>دخول</span>
        <strong className={"block text-[#234d4d] font-semibold"}>
          {dateTime(session.loginAt)}
        </strong>
      </div>
      <div>
        <span className={"block text-[#92a09f] text-[9px]"}>خروج</span>
        <strong className={"block text-[#234d4d] font-semibold"}>
          {session.ongoing ? "جارية الآن" : dateTime(session.logoutAt as string)}
        </strong>
      </div>
      <div className={"text-end"}>
        <span className={"block text-[#92a09f] text-[9px]"}>المدة / النشاط</span>
        <strong className={"block text-[#234d4d] font-semibold"}>
          {formatDuration(session.durationSeconds)} ·{" "}
          {formatDuration(session.activeDurationSeconds)}
        </strong>
      </div>
    </div>
  );
}

// ==================== Employee Activity Modal ====================

function EmployeeActivityModal({
  employeeId,
  employee,
  onOpenChange,
}: {
  employeeId: string;
  employee: EmployeePerformanceEntry;
  onOpenChange: (open: boolean) => void;
}) {
  const detail = useQuery({
    queryKey: ["employee-session-detail", employeeId],
    queryFn: () => api<EmployeeSessionDetail>(`/dashboard/employee-sessions/${employeeId}`),
  });
  const data = detail.data?.data;
  return (
    <Modal
      title={employee.fullName}
      description={`${roleLabel(employee.role)} · ${employee.employeeId ?? "—"}`}
      open
      onOpenChange={onOpenChange}
    >
      <div className={"flex flex-col gap-[20px] mt-[6px]"}>
        <div className={"flex items-center gap-[14px]"}>
          <div className={"relative"}>
            <EmployeeAvatar fullName={employee.fullName} avatar={employee.avatar} size={56} />
            {data && (
              <PresenceDot presence={data.presence} className={"absolute end-0 bottom-0"} />
            )}
          </div>
          {data && (
            <span
              className={
                "inline-flex items-center gap-[6px] text-[11px] font-semibold text-[#466a66] bg-[#edf6f4] rounded-full [padding:5px_12px]"
              }
            >
              {PRESENCE_LABEL[data.presence]}
            </span>
          )}
        </div>
        {detail.error ? (
          <ErrorBox error={detail.error} retry={() => void detail.refetch()} />
        ) : detail.isPending ? (
          <Loading />
        ) : data ? (
          <>
            <div>
              <p className={"text-[11px] font-semibold text-[#466a66] mb-[10px]"}>
                الأداء الكلي (كل الأوقات)
              </p>
              <div
                className={
                  "grid grid-cols-3 gap-[10px] [&>div]:[border:1px_solid_var(--border)] [&>div]:rounded-[9px] [&>div]:[padding:11px] [&_span]:text-[9.5px] [&_span]:text-[#748789] [&_span]:flex [&_span]:items-center [&_span]:gap-[4px] [&_strong]:block [&_strong]:text-[15px] [&_strong]:font-bold [&_strong]:text-[#234d4d] [&_strong]:mt-[5px]"
                }
              >
                <div>
                  <span>
                    <Package size={11} /> مباعة
                  </span>
                  <strong>{data.allTime.unitsSold}</strong>
                </div>
                <div>
                  <span>
                    <PackageCheck size={11} /> مكتملة
                  </span>
                  <strong>{data.allTime.completedOrders}</strong>
                </div>
                <div>
                  <span>
                    <Undo2 size={11} /> مرتجعة
                  </span>
                  <strong>{data.allTime.returnedUnits}</strong>
                </div>
              </div>
            </div>
            <div
              className={
                "grid grid-cols-2 gap-[10px] [&>div]:[border:1px_solid_var(--border)] [&>div]:rounded-[9px] [&>div]:[padding:11px] [&_span]:text-[9.5px] [&_span]:text-[#748789] [&_span]:flex [&_span]:items-center [&_span]:gap-[5px] [&_strong]:block [&_strong]:text-[12.5px] [&_strong]:font-semibold [&_strong]:text-[#234d4d] [&_strong]:mt-[6px]"
              }
            >
              <div>
                <span>
                  <LogIn size={12} /> آخر تسجيل دخول
                </span>
                <strong>{data.lastLogin ? dateTime(data.lastLogin.at) : "—"}</strong>
              </div>
              <div>
                <span>
                  <LogOut size={12} /> آخر تسجيل خروج
                </span>
                <strong>
                  {data.lastLogout
                    ? `${dateTime(data.lastLogout.at)} (${SESSION_END_REASON_LABEL[data.lastLogout.reason]})`
                    : "لم يسجّل خروجًا بعد"}
                </strong>
              </div>
              <div>
                <span>
                  <Timer size={12} /> مدة الجلسة{" "}
                  {data.currentOrRecentSession?.ongoing ? "الحالية" : "الأخيرة"}
                </span>
                <strong>
                  {data.currentOrRecentSession
                    ? formatDuration(data.currentOrRecentSession.durationSeconds)
                    : "—"}
                  {data.currentOrRecentSession?.ongoing && (
                    <span className={"text-[#1f9d6c] font-semibold"}> · جارية الآن</span>
                  )}
                </strong>
              </div>
              <div>
                <span>
                  <Activity size={12} /> وقت النشاط الفعلي
                </span>
                <strong>
                  {data.currentOrRecentSession
                    ? formatDuration(data.currentOrRecentSession.activeDurationSeconds)
                    : "—"}
                </strong>
              </div>
            </div>
            <div>
              <p
                className={
                  "flex items-center gap-[6px] text-[11px] font-semibold text-[#466a66] mb-[6px]"
                }
              >
                <History size={13} /> آخر الجلسات
              </p>
              {data.recentSessions.length ? (
                <div className={"max-h-[220px] overflow-auto"}>
                  {data.recentSessions.map((session, i) => (
                    <SessionRow key={i} session={session} />
                  ))}
                </div>
              ) : (
                <p className={"text-[10.5px] text-[#92a09f]"}>
                  لا يوجد سجل جلسات بعد.
                </p>
              )}
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

// ==================== Employee ID Badge Grid ====================

export function EmployeePerformanceGrid({
  employees,
}: {
  employees: EmployeePerformanceEntry[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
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
  const topId = employees[0]?.unitsSold ? employees[0]._id : null;
  const openEmployee = employees.find((e) => e._id === openId) ?? null;
  return (
    <>
      <div
        className={
          "employee-grid grid grid-cols-1 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 min-[1200px]:grid-cols-4 gap-[16px] mt-[6px]"
        }
      >
        {employees.map((employee) => (
          <EmployeeBadgeCard
            key={employee._id}
            employee={employee}
            isTop={employee._id === topId}
            onOpen={() => setOpenId(employee._id)}
          />
        ))}
      </div>
      {openEmployee && (
        <EmployeeActivityModal
          employeeId={openEmployee._id}
          employee={openEmployee}
          onOpenChange={(open) => !open && setOpenId(null)}
        />
      )}
    </>
  );
}
