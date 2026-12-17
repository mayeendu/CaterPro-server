import PDFDocument from "pdfkit";
import type { Document } from "mongodb";
import { STATUS_LABELS, type BookingStatus } from "../constants/bookings.js";

// Statuses in which the caterer has accepted the request, so the price is a fixed quotation.
export const QUOTATION_STATUSES: BookingStatus[] = ["confirmed", "preparation", "in_progress", "completed"];

const LEAF = "#1f4d3a";
const BRASS = "#b7852b";
const INK = "#18231f";
const MUTED = "#5d6b65";
const RULE = "#d9e2dc";

// The built-in PDF fonts can't draw the taka sign, so amounts use the "BDT" code.
const money = (n: number) => `BDT ${Math.round(n).toLocaleString("en-IN")}`;
const eventDay = (d: Date) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
const dhakaDay = (d: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Dhaka" }).format(d);

export const quotationNumber = (booking: Document) => `Q-${String(booking._id).slice(-8).toUpperCase()}`;

/**
 * Draws the quotation for an accepted booking. `booking` is the booking detail document:
 * the booking with customer, manager and business joined.
 */
export function renderQuotation(booking: Document): PDFKit.PDFDocument {
  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `CaterPro quotation ${quotationNumber(booking)}`, Author: "CaterPro" } });
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const snap = booking.packageSnapshot;
  const business = booking.business ?? {};
  const caterer = business.businessName || booking.manager?.name || "CaterPro caterer";

  // Header
  doc.font("Times-Bold").fontSize(26).fillColor(LEAF).text("CaterPro", left, 50);
  doc.font("Helvetica").fontSize(9).fillColor(MUTED).text("Catering for every occasion", left, 80);
  doc.font("Helvetica-Bold").fontSize(18).fillColor(INK).text("Quotation", left, 50, { width, align: "right" });
  doc
    .font("Helvetica")
    .fontSize(9)
    .fillColor(MUTED)
    .text(`No. ${quotationNumber(booking)}`, left, 74, { width, align: "right" })
    .text(`Issued ${dhakaDay(booking.confirmedAt ?? booking.updatedAt ?? booking.createdAt)}`, { width, align: "right" })
    .text(`Status: ${STATUS_LABELS[booking.status as BookingStatus]}`, { width, align: "right" });
  doc.moveTo(left, 118).lineTo(left + width, 118).lineWidth(1.5).strokeColor(BRASS).stroke();

  // Parties
  const half = width / 2 - 10;
  const partiesTop = 134;
  const party = (x: number, label: string, lines: (string | undefined | null)[]) => {
    doc.font("Helvetica-Bold").fontSize(9).fillColor(BRASS).text(label, x, partiesTop, { width: half });
    doc.font("Helvetica").fontSize(10).fillColor(INK);
    for (const line of lines.filter(Boolean)) doc.text(String(line), { width: half });
    return doc.y;
  };
  const yA = party(left, "Prepared for", [booking.customer?.name, booking.customer?.email, booking.customer?.phone]);
  const yB = party(left + half + 20, "Caterer", [caterer, business.businessName ? booking.manager?.name : null, business.phone, business.address]);

  // Event details
  let y = Math.max(yA, yB) + 22;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(BRASS).text("Event", left, y);
  y = doc.y + 4;
  const detail = (label: string, value: string) => {
    doc.font("Helvetica").fontSize(10).fillColor(MUTED).text(label, left, y, { width: 110 });
    doc.fillColor(INK).text(value, left + 110, y, { width: width - 110 });
    y = doc.y + 4;
  };
  detail("Occasion", booking.eventType);
  detail("Date", eventDay(booking.eventDate));
  detail("Venue", booking.location);
  detail("Guests", String(booking.guestCount));

  // Price table
  y += 14;
  const cols = [
    { label: "Package", x: left, w: width - 270, align: "left" as const },
    { label: "Guests", x: left + width - 270, w: 70, align: "right" as const },
    { label: "Price per guest", x: left + width - 200, w: 100, align: "right" as const },
    { label: "Amount", x: left + width - 100, w: 100, align: "right" as const },
  ];
  doc.rect(left, y, width, 22).fill("#eef3ef");
  doc.font("Helvetica-Bold").fontSize(9).fillColor(LEAF);
  for (const c of cols) doc.text(c.label, c.x + (c.align === "left" ? 8 : -8), y + 7, { width: c.w, align: c.align });
  y += 30;
  doc.font("Helvetica").fontSize(10).fillColor(INK);
  const row = [
    snap.categoryName ? `${snap.name} (${snap.categoryName})` : snap.name,
    String(booking.guestCount),
    money(snap.pricePerPerson),
    money(booking.totalAmount),
  ];
  const rowTop = y;
  cols.forEach((c, i) => doc.text(row[i], c.x + (c.align === "left" ? 8 : -8), rowTop, { width: c.w, align: c.align }));
  y = doc.y + 10;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.75).strokeColor(RULE).stroke();
  y += 10;
  doc.font("Helvetica-Bold").fontSize(12).fillColor(INK).text("Total", left + width - 270, y, { width: 160, align: "right" });
  doc.text(money(booking.totalAmount), left + width - 108, y, { width: 100, align: "right" });
  y = doc.y + 4;

  // Menu
  y += 18;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(BRASS).text("Menu included", left, y);
  y = doc.y + 4;
  const courses = new Map<string, Document[]>();
  for (const item of snap.menuItems ?? []) {
    const list = courses.get(item.foodCategory) ?? [];
    list.push(item);
    courses.set(item.foodCategory, list);
  }
  for (const [course, items] of courses) {
    if (y > doc.page.height - 160) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    doc.font("Helvetica-Bold").fontSize(10).fillColor(LEAF).text(course, left, y);
    doc.font("Helvetica").fontSize(10).fillColor(INK);
    for (const item of items) {
      doc.text(`${item.name}${item.description ? `: ${item.description}` : ""}`, left + 12, doc.y + 2, { width: width - 12 });
    }
    y = doc.y + 8;
  }

  if (booking.specialInstructions) {
    doc.font("Helvetica-Bold").fontSize(9).fillColor(BRASS).text("Your notes", left, y + 6);
    doc.font("Helvetica").fontSize(10).fillColor(INK).text(booking.specialInstructions, left, doc.y + 2, { width });
    y = doc.y + 8;
  }

  // Payment terms
  if (y > doc.page.height - 170) {
    doc.addPage();
    y = doc.page.margins.top;
  }
  y += 10;
  const paid = booking.paymentStatus === "paid";
  const terms = paid
    ? `Paid in full${booking.paidAt ? ` on ${dhakaDay(booking.paidAt)}` : ""}. Transaction ${booking.transactionId ?? ""}.`
    : "Nothing is due now. Pay the total online through CaterPro (card, via Stripe) once the event is completed.";
  doc.roundedRect(left, y, width, 58, 6).lineWidth(0.75).strokeColor(RULE).stroke();
  doc.font("Helvetica-Bold").fontSize(10).fillColor(paid ? LEAF : INK).text(paid ? "Payment received" : "Payment terms", left + 12, y + 11, { width: width - 24 });
  doc.font("Helvetica").fontSize(9.5).fillColor(INK).text(terms, left + 12, doc.y + 3, { width: width - 24 });

  // Footer
  const footerY = doc.page.height - doc.page.margins.bottom - 24;
  doc
    .font("Helvetica")
    .fontSize(8)
    .fillColor(MUTED)
    .text(
      "The price is fixed: it is the package price per guest at the time of booking. Questions? hello@caterpro.com",
      left,
      footerY,
      { width, align: "center", lineBreak: false }
    );

  doc.end();
  return doc;
}
