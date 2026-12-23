const EMAIL_THEME = require("../config/emailTheme");

const { escapeHtml, formatFullName } = require("../helpers/email.helper");

const {
  createBaseEmailLayout,
  createEmailHeading,
  createEmailButton,
  createVerificationCodeCard,
} = require("../layouts/baseEmail.layout");

// ==================== Verification Email Template ====================

const createVerificationEmailTemplate = ({
  title,
  fullName,
  description,
  verificationCode,
  expirationText,
}) => {
  const { colors } = EMAIL_THEME;

  const content = `
    ${createEmailHeading({
      eyebrow: "تحقق أمان",
      title,
    })}

    <p
      style="
        margin: 0 0 16px;
        color: ${colors.text};
        font-size: 16px;
        line-height: 1.8;
      "
    >
      مرحبًا <strong>${formatFullName(fullName, "مستخدم")}</strong>،
    </p>

    <p
      style="
        margin: 0;
        color: ${colors.text};
        font-size: 16px;
        line-height: 1.8;
      "
    >
      ${escapeHtml(description)}
    </p>

    ${createVerificationCodeCard({
      verificationCode,
    })}

    <p
      style="
        margin: 0 0 10px;
        color: ${colors.text};
        font-size: 14px;
        line-height: 1.8;
      "
    >
      ${escapeHtml(expirationText)}
    </p>

    <p
      style="
        margin: 0;
        color: ${colors.muted};
        font-size: 13px;
        line-height: 1.8;
      "
    >
      إذا لم تطلب هذا الإجراء، يمكنك تجاهل هذا البريد الإلكتروني بأمان.
    </p>
  `;

  return createBaseEmailLayout({
    title,
    eyebrow: "أمان الحساب",
    preheader: description,
    content,
  });
};

// ==================== Password Reset Template ====================

const createPasswordResetTemplate = ({ fullName, resetUrl }) => {
  const { colors } = EMAIL_THEME;

  const content = `
    ${createEmailHeading({
      eyebrow: "أمان الحساب",
      title: "إعادة تعيين كلمة المرور",
      description: "تلقينا طلبًا لإعادة تعيين كلمة مرور حساب SINUORA الخاص بك.",
    })}

    <p
      style="
        margin: 0;
        color: ${colors.text};
        font-size: 16px;
        line-height: 1.8;
      "
    >
      مرحبًا <strong>${formatFullName(fullName, "مستخدم")}</strong>،
      اضغط على الزر أدناه لإنشاء كلمة مرور جديدة.
    </p>

    ${createEmailButton({
      label: "إعادة تعيين كلمة المرور",
      url: resetUrl,
    })}

    <p
      style="
        margin: 0 0 12px;
        color: ${colors.text};
        font-size: 14px;
        line-height: 1.8;
      "
    >
      تنتهي صلاحية هذا الرابط الآمن خلال 15 دقيقة.
    </p>

    <p
      style="
        margin: 0 0 8px;
        color: ${colors.muted};
        font-size: 13px;
        line-height: 1.7;
      "
    >
      إذا لم يعمل الزر، انسخ هذا الرابط وألصقه في متصفحك:
    </p>

    <p
      style="
        margin: 0;
        color: ${colors.primary};
        font-size: 12px;
        line-height: 1.7;
        word-break: break-all;
      "
    >
      ${escapeHtml(resetUrl)}
    </p>
  `;

  return createBaseEmailLayout({
    title: "إعادة تعيين كلمة المرور",
    eyebrow: "إعادة تعيين كلمة المرور",
    preheader: "استخدم الرابط الآمن لإعادة تعيين كلمة مرور حساب SINUORA الخاص بك.",
    content,
  });
};

// ==================== Account Activation Template ====================

const createAccountActivationTemplate = ({ fullName, activationUrl }) => {
  const { colors } = EMAIL_THEME;

  const content = `
    ${createEmailHeading({
      eyebrow: "مرحبًا بك في SINUORA",
      title: "فعّل حساب لوحة التحكم الخاص بك",
      description:
        "أنشأ أحد المسؤولين حساب لوحة تحكم SINUORA لك.",
    })}

    <p
      style="
        margin: 0;
        color: ${colors.text};
        font-size: 16px;
        line-height: 1.8;
      "
    >
      مرحبًا <strong>${formatFullName(fullName, "مستخدم")}</strong>،
      فعّل حسابك وأنشئ كلمة مرور آمنة باستخدام الزر أدناه.
    </p>

    ${createEmailButton({
      label: "تفعيل الحساب",
      url: activationUrl,
    })}

    <p
      style="
        margin: 0 0 12px;
        color: ${colors.text};
        font-size: 14px;
        line-height: 1.8;
      "
    >
      تنتهي صلاحية رابط التفعيل هذا خلال 24 ساعة.
    </p>

    <p
      style="
        margin: 0;
        color: ${colors.primary};
        font-size: 12px;
        line-height: 1.7;
        word-break: break-all;
      "
    >
      ${escapeHtml(activationUrl)}
    </p>
  `;

  return createBaseEmailLayout({
    title: "فعّل حساب SINUORA الخاص بك",
    eyebrow: "تفعيل الحساب",
    preheader: "فعّل حساب لوحة تحكم SINUORA الجديد الخاص بك.",
    content,
  });
};

// ==================== Exports ====================

module.exports = {
  createVerificationEmailTemplate,
  createPasswordResetTemplate,
  createAccountActivationTemplate,
};
