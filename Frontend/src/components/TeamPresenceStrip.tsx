import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { cn, roleLabel } from "../lib/utils";
import { PRESENCE_LABEL } from "../lib/employeeActivity";
import { sortByPresence, splitVisible } from "../lib/teamPresence";
import { PresenceDot, PRESENCE_DOT_CLASS, initials } from "./TeamMemberBadge";
import type { TeamMember } from "../lib/types";

// ==================== Overview Hero Banner - Team Presence Strip ====================
// Replaces the old "انتقل إلى الطلبات" banner action with a facepile of
// every active team member's avatar + live presence, reusing the same
// /users/team roster Orders.tsx already fetches (shared query cache) and
// the same presence-dot styling as the Team Members page badges. Pure
// ordering/overflow logic lives in lib/teamPresence.ts so it's unit-
// testable without rendering this component.

const MAX_VISIBLE_DESKTOP = 8;
const MAX_VISIBLE_MOBILE = 5;

const AVATAR_CLASS =
  "relative w-[52px] h-[52px] max-[768px]:w-[40px] max-[768px]:h-[40px] rounded-full shrink-0 [border:2px_solid_white] [box-shadow:0_3px_8px_#12353026] [&:not(:first-child)]:ms-[-14px] max-[768px]:[&:not(:first-child)]:ms-[-11px]";

function StripAvatar({ member, zIndex }: { member: TeamMember; zIndex: number }) {
  const title = `${member.fullName} · ${roleLabel(member.role)} · ${PRESENCE_LABEL[member.presence]}`;
  return (
    <div className={AVATAR_CLASS} style={{ zIndex }} title={title}>
      {member.avatar?.url ? (
        <img
          src={member.avatar.url}
          alt=""
          className={"w-full h-full rounded-full object-cover"}
        />
      ) : (
        <span
          className={
            "w-full h-full flex items-center justify-center rounded-full bg-[#e8f1ef] text-primary font-[650] text-[18px] max-[768px]:text-[15px]"
          }
        >
          {initials(member.fullName)}
        </span>
      )}
      <PresenceDot
        presence={member.presence}
        className={"absolute start-[1px] bottom-[1px]"}
      />
    </div>
  );
}

function OverflowAvatar({ count, zIndex }: { count: number; zIndex: number }) {
  return (
    <div
      className={cn(AVATAR_CLASS, "flex items-center justify-center")}
      style={{ zIndex }}
      title={`+${count} ${count === 1 ? "عضو آخر" : "أعضاء آخرون"}`}
    >
      <span
        className={cn(
          "w-full h-full flex items-center justify-center rounded-full text-white font-[650] text-[13px] max-[768px]:text-[11px]",
          PRESENCE_DOT_CLASS.offline,
        )}
      >
        +{count}
      </span>
    </div>
  );
}

// Renders one capped slice of the roster. Two slices (desktop/mobile cap)
// are rendered side by side and toggled with the same `max-[768px]:`
// breakpoint used everywhere else in this codebase, rather than a JS
// window-width check - that way the visible count stays correct across a
// live resize/orientation change, with no resize listener needed.
function Strip({
  ordered,
  max,
  className,
}: {
  ordered: TeamMember[];
  max: number;
  className: string;
}) {
  const { visible, overflowCount } = splitVisible(ordered, max);
  return (
    <div className={cn("flex items-center z-[1]", className)} aria-label="أعضاء الفريق النشطون">
      {visible.map((member, i) => (
        <StripAvatar key={member._id} member={member} zIndex={i + 1} />
      ))}
      {overflowCount > 0 && (
        <OverflowAvatar count={overflowCount} zIndex={visible.length + 1} />
      )}
    </div>
  );
}

export function TeamPresenceStrip() {
  const team = useQuery({
    queryKey: ["users", "team"],
    queryFn: () => api<TeamMember[]>("/users/team"),
    refetchInterval: 30_000,
  });
  const members = team.data?.data;
  if (!members?.length) return null;

  const ordered = sortByPresence(members);

  return (
    <>
      <Strip ordered={ordered} max={MAX_VISIBLE_DESKTOP} className={"max-[768px]:hidden"} />
      <Strip ordered={ordered} max={MAX_VISIBLE_MOBILE} className={"hidden max-[768px]:flex"} />
    </>
  );
}
