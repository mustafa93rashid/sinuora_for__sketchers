import QRCode from "qrcode";
import type { Order } from "./types";
import { money } from "./utils";

// ==================== Custom Sinuora Receipt ====================
// "طباعة وصل سينيورا" - a merchant-designed receipt built entirely from
// data already on the order, distinct from "طباعة وصل الوسيط" (the
// official Al-Waseet PDF, streamed through the Backend's own proxy so its
// token-bearing qr_link is never exposed - see Orders.tsx ShippingPanel).
// The official Al-Waseet documentation explicitly allows merchants to
// design their own receipt using the generated qr_id, so this never
// invents a shipment identifier: it only ever renders the real
// `order.shipping.externalOrderId` and refuses to run without one.
//
// Built with DOM methods (createElement/textContent), not
// document.write/innerHTML-with-interpolation, so customer-entered text
// (name, phone, notes, landmark) can never be interpreted as markup.

const PRINT_STYLES = `
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body {
    width: 80mm;
    margin: 0 auto;
    padding: 8px 10px 16px;
    font-family: "Tahoma", "Segoe UI", Arial, sans-serif;
    color: #111;
    font-size: 12px;
    line-height: 1.5;
  }
  header { text-align: center; margin-bottom: 8px; }
  header img { max-width: 120px; max-height: 60px; }
  h1 { font-size: 14px; margin: 6px 0 0; }
  .divider { border-top: 1px dashed #000; margin: 8px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; margin: 3px 0; }
  .row span:first-child { color: #333; }
  .row strong { text-align: left; }
  .qr-wrap { text-align: center; margin: 12px 0 4px; }
  .qr-wrap svg { width: 140px; height: 140px; }
  .qr-id { text-align: center; font-weight: bold; letter-spacing: 1px; margin-top: 4px; }
  .cod { margin-top: 10px; padding-top: 8px; border-top: 1px solid #000; font-size: 15px; font-weight: bold; }
  .notes { margin-top: 8px; font-size: 11px; color: #333; white-space: pre-wrap; }
  footer { text-align: center; margin-top: 14px; font-size: 10px; color: #555; }
  @media print { body { padding: 4px 8px 10px; } }
`;

export const canPrintSinuoraReceipt = (order: Order) =>
  order.shipping?.integrationStatus === "registered" &&
  Boolean(order.shipping?.externalOrderId);

const row = (doc: Document, label: string, value: string, opts: { dir?: "ltr" | "auto" } = {}) => {
  const p = doc.createElement("div");
  p.className = "row";
  const span = doc.createElement("span");
  span.textContent = label;
  const strong = doc.createElement("strong");
  strong.textContent = value;
  if (opts.dir) strong.dir = opts.dir;
  p.append(span, strong);
  return p;
};

export async function printSinuoraReceipt(order: Order) {
  const qrId = order.shipping?.externalOrderId;
  if (!qrId) {
    // Only enabled after a successful registration - see
    // canPrintSinuoraReceipt. Never fabricate a placeholder id here.
    throw new Error("لا يوجد رقم شحنة شركة الوسيط حقيقي لهذا الطلب بعد");
  }

  // Library-generated SVG markup from a value we control (the real
  // qr_id) - not user input, safe to insert as markup.
  const qrSvg = await QRCode.toString(String(qrId), {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
  });

  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const customer = order.customer;
  const shipping = order.shipping;
  const deliveryLine = [shipping?.cityName, shipping?.regionName, customer.nearestLandmark]
    .filter(Boolean)
    .join(" - ");

  const win = window.open("", "_blank", "width=420,height=640");
  if (!win) {
    throw new Error("تعذّر فتح نافذة الطباعة - تحقق من إعدادات حظر النوافذ المنبثقة");
  }

  const doc = win.document;
  doc.title = `وصل سينيورا - ${order.orderNumber}`;

  const style = doc.createElement("style");
  style.textContent = PRINT_STYLES;
  doc.head.appendChild(style);

  const header = doc.createElement("header");
  const logo = doc.createElement("img");
  logo.src = `${window.location.origin}/sinuora-logo.png`;
  logo.alt = "Sinuora";
  const h1 = doc.createElement("h1");
  h1.textContent = "وصل توصيل";
  header.append(logo, h1);

  const divider = () => {
    const d = doc.createElement("div");
    d.className = "divider";
    return d;
  };

  doc.body.append(
    header,
    divider(),
    row(doc, "رقم الطلب", order.orderNumber, { dir: "ltr" }),
    row(doc, "العميل", customer.name || "—", { dir: "auto" }),
    row(doc, "الهاتف", customer.phone || "—", { dir: "ltr" }),
  );

  if (deliveryLine) {
    doc.body.appendChild(row(doc, "التوصيل", deliveryLine, { dir: "auto" }));
  }

  doc.body.appendChild(row(doc, "عدد القطع", String(itemCount)));

  if (order.notes?.trim()) {
    const notes = doc.createElement("div");
    notes.className = "notes";
    notes.textContent = `ملاحظات: ${order.notes.trim()}`;
    doc.body.appendChild(notes);
  }

  doc.body.appendChild(divider());

  // Parsed (not innerHTML-assigned) even though the source is trusted
  // library output, not user input - keeps this file free of any string-
  // to-markup injection point.
  const qrWrap = doc.createElement("div");
  qrWrap.className = "qr-wrap";
  const qrNode = new DOMParser().parseFromString(qrSvg, "image/svg+xml").documentElement;
  qrWrap.appendChild(doc.importNode(qrNode, true));
  doc.body.appendChild(qrWrap);

  const qrIdLine = doc.createElement("div");
  qrIdLine.className = "qr-id";
  qrIdLine.dir = "ltr";
  qrIdLine.textContent = String(qrId);
  doc.body.appendChild(qrIdLine);

  const codRow = row(doc, "المبلغ المطلوب تحصيله", money(order.totalAmount));
  codRow.classList.add("cod");
  doc.body.appendChild(codRow);

  const footer = doc.createElement("footer");
  footer.textContent = "سينيورا · Sinuora";
  doc.body.appendChild(footer);

  win.focus();
  win.onafterprint = () => win.close();
  win.print();
}
