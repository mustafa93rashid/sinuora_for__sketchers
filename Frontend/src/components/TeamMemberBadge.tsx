import { useQuery } from "@tanstack/react-query";
import { IdCard, LogIn, LogOut, Timer, Activity, History } from "lucide-react";
import { api } from "../lib/api";
import { cn, roleLabel, dateTime } from "../lib/utils";
import {
  PRESENCE_LABEL,
  SESSION_END_REASON_LABEL,
  formatDuration,
} from "../lib/employeeActivity";
import { Modal, Loading, ErrorBox, Badge, Button } from "./ui";
import type { TeamMember, UserSessionDetail, Presence } from "../lib/types";

// ==================== Team Members Badge Cards ====================
// Premium vertical employee-ID-badge cards for the Team Members (/users)
// page - identity and presence only (name, role, employee ID, account
// status, online/idle/offline). No sales figures here - those live
// exclusively in the Overview dashboard's separate Employee Performance
// section, untouched by this component. Clicking a card's main surface
// opens the activity modal (real login/logout/session history); the
// management actions (role/status/delete) stay as ordinary buttons a
// superadmin can use without leaving the page, same as the table they
// replace.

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

function MemberAvatar({
  fullName,
  avatar,
  size = 76,
}: {
  fullName: string;
  avatar?: string;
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

function accountStatus(member: TeamMember) {
  return !member.isAccountActivated
    ? "Pending activation"
    : member.isActive
      ? "Active"
      : "Inactive";
}

function badgeCardClass() {
  return cn(
    "team-badge relative flex flex-col items-center text-center overflow-hidden",
    "bg-gradient-to-b from-white/90 to-[#eef7f6]/75 backdrop-blur-[6px]",
    "[border:1px_solid_#ffffffa6] rounded-[18px] [box-shadow:0_1px_0_#ffffff_inset,0_10px_28px_#0074780f]",
  );
}

export function TeamMemberCard({
  member,
  canManage,
  disableActions,
  onOpenActivity,
  onAction,
}: {
  member: TeamMember;
  canManage: boolean;
  disableActions: boolean;
  onOpenActivity: () => void;
  onAction: (action: "role" | "status" | "delete") => void;
}) {
  return (
    <div className={badgeCardClass()}>
      <div
        role="button"
        tabIndex={0}
        onClick={onOpenActivity}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenActivity();
          }
        }}
        className={"flex flex-col items-center w-full cursor-pointer"}
      >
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
        <div className={"flex flex-col items-center [padding:16px_18px_14px] w-full"}>
          <div className={"relative"}>
            <MemberAvatar fullName={member.fullName} avatar={member.avatar?.url} />
            <PresenceDot
              presence={member.presence}
              className={"absolute end-[1px] bottom-[1px]"}
            />
          </div>
          <strong
            className={"block text-[13px] font-semibold mt-[12px] truncate max-w-full"}
            title={member.fullName}
          >
            {member.fullName}
          </strong>
          <div className={"flex items-center gap-[6px] mt-[6px] flex-wrap justify-center"}>
            <span
              className={
                "inline-block text-[9px] font-semibold text-[#466a66] bg-[#edf6f4] rounded-full [padding:3px_10px]"
              }
            >
              {roleLabel(member.role)}
            </span>
            <Badge>{accountStatus(member)}</Badge>
          </div>
          <span
            className={
              "inline-flex items-center gap-[4px] text-[9.5px] font-semibold text-[#6b9b91] mt-[7px] [letter-spacing:.3px]"
            }
          >
            <IdCard size={11} /> {member.employeeId ?? "—"}
          </span>
        </div>
      </div>
      {canManage && (
        <div
          className={
            "w-full flex gap-[6px] flex-wrap justify-center [padding:0_14px_14px] [&_button]:text-[9.5px] [&_button]:min-h-[30px] [&_button]:[padding:0_10px]"
          }
        >
          <Button variant="ghost" disabled={disableActions} onClick={() => onAction("role")}>
            تغيير الدور
          </Button>
          <Button variant="ghost" disabled={disableActions} onClick={() => onAction("status")}>
            {member.isActive ? "إلغاء التنشيط" : "تنشيط"}
          </Button>
          <Button variant="danger" disabled={disableActions} onClick={() => onAction("delete")}>
            حذف
          </Button>
        </div>
      )}
    </div>
  );
}

// ==================== Session History Row ====================

function SessionRow({
  session,
}: {
  session: UserSessionDetail["recentSessions"][number];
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

// ==================== Member Activity Modal ====================

export function TeamMemberActivityModal({
  memberId,
  member,
  onOpenChange,
}: {
  memberId: string;
  member: TeamMember;
  onOpenChange: (open: boolean) => void;
}) {
  const detail = useQuery({
    queryKey: ["user-session-detail", memberId],
    queryFn: () => api<UserSessionDetail>(`/users/${memberId}/sessions`),
  });
  const data = detail.data?.data;
  return (
    <Modal
      title={member.fullName}
      description={`${roleLabel(member.role)} · ${member.employeeId ?? "—"}`}
      open
      onOpenChange={onOpenChange}
    >
      <div className={"flex flex-col gap-[20px] mt-[6px]"}>
        <div className={"flex items-center gap-[14px]"}>
          <div className={"relative"}>
            <MemberAvatar fullName={member.fullName} avatar={member.avatar?.url} size={56} />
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
                  <Timer size={12} /> مدة الجلسة الحالية
                </span>
                <strong>
                  {data.currentSession
                    ? formatDuration(data.currentSession.durationSeconds)
                    : "لا توجد جلسة نشطة"}
                </strong>
              </div>
              <div>
                <span>
                  <Timer size={12} /> مدة آخر جلسة
                </span>
                <strong>
                  {data.lastSession
                    ? formatDuration(data.lastSession.durationSeconds)
                    : "—"}
                </strong>
              </div>
              <div className={"col-span-2"}>
                <span>
                  <Activity size={12} /> وقت النشاط الفعلي
                </span>
                <strong>
                  {data.currentSession || data.lastSession
                    ? formatDuration(data.activeWorkingTimeSeconds)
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
                <History size={13} /> آخر 10 جلسات دخول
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
