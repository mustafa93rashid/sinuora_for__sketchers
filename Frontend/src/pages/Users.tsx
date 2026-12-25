import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api, query } from "../lib/api";
import { useAuth } from "../lib/auth";
import { roleLabel } from "../lib/utils";
import type { TeamMember, Role } from "../lib/types";
import {
  PageTitle,
  Button,
  Loading,
  ErrorBox,
  Pager,
  Modal,
  FieldsForm,
  PANEL_CLASS,
} from "../components/ui";
import {
  TeamMemberCard,
  TeamMemberActivityModal,
} from "../components/TeamMemberBadge";
const roles: Role[] = ["superadmin", "manager", "saler", "follow-up"];
export default function Users() {
  const { user } = useAuth(),
    cache = useQueryClient();
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [modal, setModal] = useState(""),
    [selected, setSelected] = useState<TeamMember | null>(null),
    [activityId, setActivityId] = useState<string | null>(null);
  const result = useQuery({
    queryKey: ["users", page, search],
    queryFn: () => api<TeamMember[]>(`/users${query({ page, search, limit: 15 })}`),
  });
  const done = () => {
    void cache.invalidateQueries({ queryKey: ["users"] });
    setModal("");
  };
  const activityMember =
    result.data?.data.find((m) => m._id === activityId) ?? null;
  return (
    <>
      <PageTitle
        title="فريقك"
        description="الأشخاص الذين يحافظون على سير العمل."
        action={
          user?.role === "superadmin" && (
            <Button onClick={() => setModal("create")}>
              <Plus size={17} />
              دعوة عضو
            </Button>
          )
        }
      />
      <section className={PANEL_CLASS}>
        <div
          className={
            "toolbar [padding:18px_21px] [border-bottom:1px_solid_var(--border)] flex items-center justify-between gap-[15px] flex-wrap [&>input]:max-w-[350px] [&_select]:text-[11px] max-[768px]:[padding:14px] max-[768px]:gap-[15px] max-[768px]:items-stretch"
          }
        >
          <input
            aria-label="البحث في الفريق"
            placeholder="ابحث بالاسم أو البريد الإلكتروني أو الهاتف…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        {result.isPending ? (
          <Loading />
        ) : result.error ? (
          <ErrorBox error={result.error} retry={() => void result.refetch()} />
        ) : (
          <>
            <div
              className={
                "team-grid grid grid-cols-1 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 min-[1200px]:grid-cols-4 gap-[16px] [padding:20px_21px]"
              }
            >
              {result.data.data.map((member) => (
                <TeamMemberCard
                  key={member._id}
                  member={member}
                  canManage={user?.role === "superadmin"}
                  disableActions={member._id === user?._id}
                  onOpenActivity={() => setActivityId(member._id)}
                  onAction={(action) => {
                    setSelected(member);
                    setModal(action);
                  }}
                />
              ))}
            </div>
            <Pager
              page={page}
              pagination={result.data.pagination}
              onChange={setPage}
            />
          </>
        )}
      </section>
      <Modal
        open={!!modal}
        onOpenChange={(v) => !v && setModal("")}
        title={
          modal === "create"
            ? "دعوة عضو فريق"
            : modal === "role"
              ? "تغيير الدور"
              : modal === "delete"
                ? "حذف عضو الفريق"
                : "تغيير حالة الحساب"
        }
      >
        <FieldsForm
          key={`${modal}-${selected?._id}`}
          fields={
            modal === "create"
              ? [
                  { name: "fullName", label: "الاسم الكامل", required: true },
                  {
                    name: "email",
                    label: "البريد الإلكتروني",
                    type: "email",
                    required: true,
                  },
                  {
                    name: "role",
                    label: "الدور",
                    value: "saler",
                    options: roles.map((r) => ({
                      value: r,
                      label: roleLabel(r),
                    })),
                  },
                ]
              : modal === "role"
                ? [
                    {
                      name: "role",
                      label: "الدور",
                      value: selected?.role,
                      options: roles.map((r) => ({
                        value: r,
                        label: roleLabel(r),
                      })),
                    },
                  ]
                : []
          }
          submit={modal === "create" ? "إرسال بريد التفعيل" : "تأكيد التغيير"}
          onSubmit={async (data) => {
            const path =
              modal === "create"
                ? "/users"
                : `/users/${selected!._id}${modal === "delete" ? "" : `/${modal}`}`;
            await api(path, {
              method:
                modal === "create"
                  ? "POST"
                  : modal === "delete"
                    ? "DELETE"
                    : "PATCH",
              body:
                modal === "delete"
                  ? undefined
                  : modal === "status"
                    ? { isActive: !selected!.isActive }
                    : Object.fromEntries(data),
            });
            done();
          }}
        >
          {modal === "create" ? (
            <p className={"muted text-muted-foreground font-normal"}>
              سيستلمون بريدًا إلكترونيًا لتعيين كلمة المرور وتفعيل حسابهم.
            </p>
          ) : (
            <p>
              {selected?.fullName}
              {modal === "delete"
                ? " سيتم إلغاء تنشيطه والاحتفاظ به لسجل التدقيق."
                : ": قد يُنهي هذا التغيير جلسته الحالية."}
            </p>
          )}
        </FieldsForm>
      </Modal>
      {activityMember && (
        <TeamMemberActivityModal
          memberId={activityMember._id}
          member={activityMember}
          onOpenChange={(open) => !open && setActivityId(null)}
        />
      )}
    </>
  );
}
