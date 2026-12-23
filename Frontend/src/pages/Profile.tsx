import { useState } from "react";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { roleLabel } from "../lib/utils";
import {
  PageTitle,
  FieldsForm,
  Button,
  ErrorBox,
  PANEL_PADDED_CLASS,
} from "../components/ui";
export default function Profile() {
  const { user, reload } = useAuth();
  const [emailStep, setEmailStep] = useState(false),
    [passwordStep, setPasswordStep] = useState(false),
    [error, setError] = useState<unknown>(null);
  return (
    <>
      <PageTitle
        title="الملف الشخصي"
        description="بياناتك وأمان حسابك، في مكان واحد."
      />
      <div
        className={
          "detail-grid grid [grid-template-columns:minmax(0,_1.8fr)_minmax(280px,_1fr)] gap-[24px] items-start [&>div]:min-w-0 [&>aside]:min-w-0 min-[768px]:max-[1200px]:grid-cols-[1fr] min-[768px]:max-[1200px]:[&>aside]:grid min-[768px]:max-[1200px]:[&>aside]:[grid-template-columns:1fr_1fr] min-[768px]:max-[1200px]:[&>aside]:gap-[20px] min-[768px]:max-[1200px]:[&>aside>.sticky-summary:only-child]:col-span-2 max-[768px]:grid-cols-[1fr] max-[768px]:gap-[0] max-[768px]:[&>aside]:min-w-0"
        }
      >
        <div>
          <section className={PANEL_PADDED_CLASS}>
            <div
              className={
                "profile-summary flex items-center gap-[17px] mb-[22px] [&_h2]:mb-[5px] [&_p]:m-0"
              }
            >
              {user?.avatar?.url ? (
                <img
                  className={
                    "profile-photo w-[60px] h-[60px] rounded-full object-cover"
                  }
                  src={user.avatar.url}
                  alt="الملف الشخصي"
                />
              ) : (
                <span
                  className={
                    "avatar inline-flex items-center justify-center w-[35px] h-[35px] rounded-full bg-[#e8f1ef] text-primary font-[650] shrink-0 [&.large]:h-[58px] [&.large]:w-[58px] [&.large]:text-[22px] large"
                  }
                >
                  {user?.fullName[0]}
                </span>
              )}
              <div>
                <h2>{user?.fullName}</h2>
                <p className={"muted text-muted-foreground font-normal"}>
                  {roleLabel(user!.role)}
                </p>
              </div>
            </div>
            <FieldsForm
              submit="تحديث الملف الشخصي"
              fields={[
                {
                  name: "fullName",
                  label: "الاسم الكامل",
                  required: true,
                  value: user?.fullName,
                },
                {
                  name: "phone",
                  label: "رقم الهاتف",
                  type: "tel",
                  value: user?.phone,
                },
                { name: "avatar", label: "صورة الملف الشخصي", type: "file" },
              ]}
              onSubmit={async (data) => {
                if (!data.get("phone")) data.delete("phone");
                const file = data.get("avatar");
                if (file instanceof File && !file.size) data.delete("avatar");
                await api("/users/profile", { method: "PATCH", body: data });
                await reload();
              }}
            />
            {user?.avatar?.url && (
              <Button
                variant="ghost"
                onClick={() =>
                  void api("/users/profile/image", { method: "DELETE" })
                    .then(reload)
                    .catch(setError)
                }
              >
                إزالة صورة الملف الشخصي
              </Button>
            )}
            {error != null && <ErrorBox error={error} />}
          </section>
        </div>
        <aside>
          <section className={PANEL_PADDED_CLASS}>
            <h2>تغيير البريد الإلكتروني</h2>
            <p className={"muted text-muted-foreground font-normal"}>
              الحالي: <span dir="ltr">{user?.email}</span>
            </p>
            <FieldsForm
              key={String(emailStep)}
              submit={emailStep ? "تحقق من البريد الجديد" : "إرسال رمز التحقق"}
              fields={
                emailStep
                  ? [
                      {
                        name: "verificationCode",
                        label: "رمز تحقق من 6 أرقام",
                        required: true,
                      },
                    ]
                  : [
                      {
                        name: "newEmail",
                        label: "البريد الإلكتروني الجديد",
                        type: "email",
                        required: true,
                      },
                      {
                        name: "currentPassword",
                        label: "كلمة المرور الحالية",
                        type: "password",
                        required: true,
                      },
                    ]
              }
              onSubmit={async (data) => {
                await api(
                  `/users/profile/email-change/${emailStep ? "verify" : "request"}`,
                  { method: "POST", body: Object.fromEntries(data) },
                );
                if (emailStep) {
                  await reload();
                } else setEmailStep(true);
              }}
            />
          </section>
          <section className={PANEL_PADDED_CLASS}>
            <h2>تغيير كلمة المرور</h2>
            <p className={"muted text-muted-foreground font-normal"}>
              سيتم إرسال رمز تحقق إلى بريدك الإلكتروني. تغيير كلمة المرور سينهي
              جلستك الحالية.
            </p>
            <FieldsForm
              key={String(passwordStep)}
              submit={
                passwordStep ? "تحقق وغيّر كلمة المرور" : "إرسال رمز التحقق"
              }
              fields={
                passwordStep
                  ? [
                      {
                        name: "verificationCode",
                        label: "رمز تحقق من 6 أرقام",
                        required: true,
                      },
                      {
                        name: "newPassword",
                        label: "كلمة المرور الجديدة",
                        type: "password",
                        required: true,
                        hint: "8 إلى 128 حرفًا: حروف كبيرة وصغيرة، رقم، ورمز خاص.",
                      },
                      {
                        name: "confirmPassword",
                        label: "تأكيد كلمة المرور",
                        type: "password",
                        required: true,
                      },
                    ]
                  : [
                      {
                        name: "currentPassword",
                        label: "كلمة المرور الحالية",
                        type: "password",
                        required: true,
                      },
                    ]
              }
              onSubmit={async (data) => {
                if (
                  passwordStep &&
                  data.get("newPassword") !== data.get("confirmPassword")
                )
                  throw new Error("كلمتا المرور غير متطابقتين.");
                await api(
                  `/auth/change-password/${passwordStep ? "verify" : "request"}`,
                  { method: "POST", body: Object.fromEntries(data) },
                );
                if (passwordStep) await reload();
                else setPasswordStep(true);
              }}
            />
          </section>
        </aside>
      </div>
    </>
  );
}
