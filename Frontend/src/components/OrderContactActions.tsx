import { Phone, MessageCircle, Instagram, Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { cn, whatsappLink, instagramDmLink } from "../lib/utils";

function Chip({
  href,
  to,
  icon: Icon,
  label,
  tint,
  disabled,
  disabledTitle,
}: {
  href?: string;
  to?: string;
  icon: typeof Phone;
  label: string;
  tint: string;
  disabled?: boolean;
  disabledTitle?: string;
}) {
  const className = cn(
    "inline-flex items-center justify-center w-[30px] h-[30px] rounded-[7px] [transition:background-color_.15s]",
    disabled ? "opacity-40 cursor-not-allowed" : tint,
  );
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  if (disabled) {
    return (
      <span
        role="button"
        aria-disabled="true"
        aria-label={label}
        title={disabledTitle}
        className={className}
        onClick={stop}
      >
        <Icon size={15} />
      </span>
    );
  }
  if (to) {
    return (
      <Link to={to} aria-label={label} title={label} className={className} onClick={stop}>
        <Icon size={15} />
      </Link>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
      className={className}
      onClick={stop}
    >
      <Icon size={15} />
    </a>
  );
}

export function OrderContactActions({
  orderId,
  phone,
  instagramUsername,
  allowEdit,
}: {
  orderId: string;
  phone?: string;
  instagramUsername?: string;
  allowEdit: boolean;
}) {
  const igLink = instagramDmLink(instagramUsername);
  return (
    <div className={"flex items-center gap-[6px]"}>
      {phone ? (
        <Chip
          href={`tel:${phone}`}
          icon={Phone}
          label="الاتصال"
          tint="bg-[#e6f1f1] text-[#007478] [&:hover]:bg-[#d7e9e9]"
        />
      ) : (
        <Chip
          icon={Phone}
          label="الاتصال"
          tint=""
          disabled
          disabledTitle="رقم الهاتف غير متوفر"
        />
      )}
      {phone ? (
        <Chip
          href={whatsappLink(phone)}
          icon={MessageCircle}
          label="مراسلة واتساب"
          tint="bg-[#eaf6f0] text-[#288475] [&:hover]:bg-[#dcf0e7]"
        />
      ) : (
        <Chip
          icon={MessageCircle}
          label="مراسلة واتساب"
          tint=""
          disabled
          disabledTitle="رقم الهاتف غير متوفر"
        />
      )}
      {igLink ? (
        <Chip
          href={igLink}
          icon={Instagram}
          label="مراسلة إنستغرام"
          tint="bg-[#fbeef6] text-[#b23a7b] [&:hover]:bg-[#f6ddec]"
        />
      ) : (
        <Chip
          icon={Instagram}
          label="مراسلة إنستغرام"
          tint=""
          disabled
          disabledTitle="لا يوجد حساب إنستغرام مسجل"
        />
      )}
      {allowEdit && (
        <Chip
          to={`/orders/${orderId}/edit`}
          icon={Pencil}
          label="تعديل الطلب"
          tint="bg-[#eef1f1] text-[#5f6f71] [&:hover]:bg-[#e3e8e8]"
        />
      )}
    </div>
  );
}
