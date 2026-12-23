const nodemailer = require("nodemailer");
const path = require("path");
const {
  createVerificationEmailTemplate,
  createPasswordResetTemplate,
  createAccountActivationTemplate,
} = require("../emails/templates/authEmail.templates");

const {
  createEquipmentRequestReceivedTemplate,
  createEquipmentStatusTemplate,
} = require("../emails/templates/equipmentEmail.templates");

const {
  createJobRequestReceivedTemplate,
  createJobRequestStatusTemplate,
} = require("../emails/templates/jobEmail.templates");

const {
  createContactMessageReceivedTemplate,
} = require("../emails/templates/contactEmail.templates");

// ==================== Create Transporter ====================

const createTransporter = () => {
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST,

    port: Number(process.env.EMAIL_PORT),

    secure: process.env.EMAIL_SECURE === "true",

    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASSWORD,
    },

    pool: true,
    maxConnections: 5,
    maxMessages: 100,
  });
};

const transporter = createTransporter();

// ==================== Send Email ====================

const sendEmail = async ({ to, subject, text, html, replyTo }) => {
  const mailOptions = {
    from: `"${process.env.EMAIL_FROM_NAME || "SINUORA"}" <${
      process.env.EMAIL_FROM || process.env.EMAIL_USER
    }>`,
    to,
    subject,
    text,
    html,
  };

  if (replyTo) {
    mailOptions.replyTo = replyTo;
  }

  return transporter.sendMail(mailOptions);
};

// ==================== Verify Email Connection ====================

const verifyEmailConnection = async () => {
  await transporter.verify();

  console.log("تم الاتصال بخادم البريد الإلكتروني بنجاح");
};

// ==================== Send Password Reset Email ====================

const sendPasswordResetEmail = async ({ to, fullName, resetUrl }) => {
  const subject = "إعادة تعيين كلمة مرور SINUORA";

  const text = `
مرحبًا ${fullName || "مستخدم"}،

تلقينا طلبًا لإعادة تعيين كلمة مرور حساب SINUORA الخاص بك.

أعد تعيين كلمة المرور باستخدام هذا الرابط:

${resetUrl}

تنتهي صلاحية هذا الرابط خلال 15 دقيقة.

إذا لم تطلب هذا الإجراء، يمكنك تجاهل هذا البريد الإلكتروني بأمان.
  `.trim();

  const html = createPasswordResetTemplate({
    fullName,
    resetUrl,
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Signup Verification Email ====================

const sendSignupVerificationEmail = async ({
  to,
  fullName,
  verificationCode,
}) => {
  const subject = "Verify Your LSA Account";

  const text = `
Hello ${fullName || "User"},

Your LSA account verification code is:

${verificationCode}

This code expires in 10 minutes.
    `.trim();

  const html = createVerificationEmailTemplate({
    title: "Verify Your Account",
    fullName,
    description:
      "Use the verification code below to confirm your email address and activate your account.",
    verificationCode,
    expirationText:
      "This verification code expires in 10 minutes and can only be used once.",
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Password Change Verification Email ====================

const sendPasswordChangeVerificationEmail = async ({
  to,
  fullName,
  verificationCode,
}) => {
  const subject = "تأكيد تغيير كلمة مرور SINUORA";

  const text = `
مرحبًا ${fullName || "مستخدم"}،

رمز التحقق لتغيير كلمة المرور هو:

${verificationCode}

تنتهي صلاحية هذا الرمز خلال 10 دقائق.

لا تشارك هذا الرمز مع أي شخص.
    `.trim();

  const html = createVerificationEmailTemplate({
    title: "تأكيد تغيير كلمة المرور",
    fullName,
    description:
      "تلقينا طلبًا لتغيير كلمة مرور حسابك. استخدم الرمز الآمن أدناه لتأكيد هذا الإجراء.",
    verificationCode,
    expirationText:
      "تنتهي صلاحية هذا الرمز خلال 10 دقائق. لا تشاركه مع أي شخص.",
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Email Change Verification Email ====================

const sendEmailChangeVerificationEmail = async ({
  to,
  fullName,
  verificationCode,
}) => {
  const subject = "تأكيد عنوان بريدك الإلكتروني الجديد في SINUORA";

  const text = `
مرحبًا ${fullName || "مستخدم"}،

رمز التحقق لتغيير البريد الإلكتروني هو:

${verificationCode}

تنتهي صلاحية هذا الرمز خلال 10 دقائق.

لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا التغيير، يمكنك تجاهل هذا البريد الإلكتروني بأمان — سيبقى بريدك الحالي لتسجيل الدخول دون تغيير.
    `.trim();

  const html = createVerificationEmailTemplate({
    title: "تأكيد بريدك الإلكتروني الجديد",
    fullName,
    description:
      "تلقينا طلبًا لتغيير عنوان البريد الإلكتروني في حسابك إلى هذا العنوان. استخدم الرمز الآمن أدناه لتأكيد هذا العنوان.",
    verificationCode,
    expirationText:
      "تنتهي صلاحية هذا الرمز خلال 10 دقائق. لا تشاركه مع أي شخص.",
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Account Activation Email ====================

const sendAccountActivationEmail = async ({ to, fullName, activationUrl }) => {
  const subject = "فعّل حساب SINUORA الخاص بك";

  const text = `
مرحبًا ${fullName || "مستخدم"}،

أنشأ أحد المسؤولين حساب لوحة تحكم SINUORA لك.

فعّل حسابك باستخدام هذا الرابط:

${activationUrl}

تنتهي صلاحية هذا الرابط خلال 24 ساعة.
    `.trim();

  const html = createAccountActivationTemplate({
    fullName,
    activationUrl,
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Equipment Request Received Email ====================

const sendEquipmentRequestReceivedEmail = async ({
  to,
  fullName,
  requestId,
  equipmentTitle,
  company,
  workLocation,
  estimatedRequiredDays,
}) => {
  const subject = "LSA Equipment Request Received";

  const text = `
Hello ${fullName || "Customer"},

Your equipment request has been received.

Equipment: ${equipmentTitle}
Company: ${company}
Work Location: ${workLocation}
Required Days: ${estimatedRequiredDays}
Reference ID: ${requestId}

Our equipment team will contact you shortly.
    `.trim();

  const html = createEquipmentRequestReceivedTemplate({
    fullName,
    requestId,
    equipmentTitle,
    company,
    workLocation,
    estimatedRequiredDays,
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Equipment Request Status Email ====================

const sendEquipmentRequestStatusEmail = async ({
  to,
  fullName,
  equipmentTitle,
  status,
}) => {
  const subjects = {
    approved: "Your LSA Equipment Request Was Approved",
    rejected: "Update Regarding Your LSA Equipment Request",
    completed: "Your LSA Equipment Request Was Completed",
  };

  const subject = subjects[status];

  if (!subject) {
    return null;
  }

  const html = createEquipmentStatusTemplate({
    fullName,
    equipmentTitle,
    status,
  });

  const text = `
Hello ${fullName || "Customer"},

Your equipment request status is now: ${status}.

Equipment: ${equipmentTitle}

Thank you,
LSA Team
    `.trim();

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Job Request Received Email ====================

const sendJobRequestReceivedEmail = async ({
  to,
  fullName,
  jobTitle,
  requestId,
}) => {
  const subject = `Application Received — ${jobTitle}`;

  const text = `
Hello ${fullName || "Applicant"},

Your application for ${jobTitle} has been received.

Application ID: ${requestId}

Our Human Resources team will review your application.
    `.trim();

  const html = createJobRequestReceivedTemplate({
    fullName,
    jobTitle,
    requestId,
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Job Request Status Email ====================

const sendJobRequestStatusEmail = async ({
  to,
  fullName,
  jobTitle,
  status,
}) => {
  const subjects = {
    accepted: `Application Accepted — ${jobTitle}`,
    rejected: `Application Update — ${jobTitle}`,
  };

  const subject = subjects[status];

  if (!subject) {
    return null;
  }

  const html = createJobRequestStatusTemplate({
    fullName,
    jobTitle,
    status,
  });

  const text = `
Hello ${fullName || "Applicant"},

Your application status for ${jobTitle} is now: ${status}.

Best regards,
LSA Human Resources Team
    `.trim();

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Send Contact Message Received Email ====================

const sendContactMessageReceivedEmail = async ({
  to,
  fullName,
  service,
  messageId,
}) => {
  const subject = "Your Inquiry Has Been Received by LSA";

  const text = `
Hello ${fullName || "Customer"},

Thank you for contacting LSA.

Service: ${service}
Reference ID: ${messageId}

Our team will review your inquiry and contact you shortly.
    `.trim();

  const html = createContactMessageReceivedTemplate({
    fullName,
    service,
    messageId,
  });

  return sendEmail({
    to,
    subject,
    text,
    html,
  });
};

// ==================== Exports ====================

module.exports = {
  sendEmail,
  verifyEmailConnection,

  sendPasswordResetEmail,
  sendSignupVerificationEmail,
  sendPasswordChangeVerificationEmail,
  sendEmailChangeVerificationEmail,
  sendAccountActivationEmail,

  sendEquipmentRequestReceivedEmail,
  sendEquipmentRequestStatusEmail,

  sendJobRequestReceivedEmail,
  sendJobRequestStatusEmail,

  sendContactMessageReceivedEmail,
};
