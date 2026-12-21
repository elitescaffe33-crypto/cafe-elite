import { visibleOrderReference } from "./order-reference.mjs";
import { receiptDate } from "./receipt-layout.mjs";

// PDF's standard fonts need no font files, network access or headless browser.
// Keep strings single-byte (WinAnsi) so stream lengths and offsets are byte exact.
function printable(value) {
  return String(value).normalize("NFC")
    .replace(/[\u2010-\u2015]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/ł/g, "l").replace(/Ł/g, "L").replace(/ı/g, "i")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff]/gu, ch => ch.normalize("NFD").match(/^[A-Za-z]/)?.[0] || "?")
    .replace(/\s+/g, " ").trim();
}

function serializePdf(pages) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count " + pages.length + " /Kids [" + pages.map((_, i) => (6 + i * 2) + " 0 R").join(" ") + "] >>",
    ...["Helvetica", "Helvetica-Bold", "Times-Bold"].map(font =>
      "<< /Type /Font /Subtype /Type1 /BaseFont /" + font + " /Encoding /WinAnsiEncoding >>"),
  ];
  for (const commands of pages) {
    const stream = commands.join("\n") + "\n";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] " +
      "/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents " + (objects.length + 2) + " 0 R >>",
      "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
    );
  }
  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = ["0000000000 65535 f "];
  objects.forEach((object, i) => {
    offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
  });
  const xref = pdf.length;
  pdf += "xref\n0 " + offsets.length + "\n" + offsets.join("\n") + "\n";
  pdf += "trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(pdf, "latin1");
}

// Conservative widths for Helvetica and Helvetica Bold. Split unusually long
// unbroken menu names as well as ordinary space-separated preparation choices.
function wrap(value, size, width) {
  const advance = ch => /[WMwm@%&Ææ]/.test(ch) ? 1 : /[ ilIjt.,:!|']/.test(ch) ? 0.34 : /[a-z0-9]/.test(ch) ? 0.62 : 0.84;
  let line = "", units = 0;
  const lines = [];
  for (const ch of printable(value)) {
    if ((units + advance(ch)) * size > width) {
      const split = line.lastIndexOf(" ");
      if (split > 0 && ch !== " ") {
        lines.push(line.slice(0, split));
        line = line.slice(split + 1);
        units = Array.from(line).reduce((sum, c) => sum + advance(c), 0);
      } else {
        lines.push(line);
        line = "";
        units = 0;
      }
    }
    if (!line && ch === " ") continue;
    line += ch;
    units += advance(ch);
  }
  if (line) lines.push(line);
  return lines;
}

const money = pence => "£" + (pence / 100).toFixed(2);
const navy = "0.06 0.16 0.24", gold = "0.95 0.78 0.43", muted = "0.29 0.36 0.41";
const white = "1 1 1", line = "0.84 0.87 0.87";

export function createCustomerPdf(order) {
  const paid = order?.type === "paid-online" && order.paymentState === "paid";
  const due = order?.type === "pay-on-collection" && order.paymentState === "pay_on_collection";
  if ((!paid && !due) || order.status === "cancelled" || !order.id ||
      !Number.isFinite(Date.parse(order.createdAt)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(order.collectionTime)) {
    throw new Error("Order is not eligible for a customer PDF.");
  }
  // Use only the saved checkout lines. They already include any automatic
  // deals and extras. Never read names, notes or pricing from the request.
  const { checkoutItems, total, discount = 0, currency } = order.pricing || {};
  if (currency !== "gbp" || !Number.isSafeInteger(total) || total <= 0 ||
      !Number.isSafeInteger(discount) || discount < 0 || !Array.isArray(checkoutItems) ||
      checkoutItems.length > 50 || checkoutItems.some(item =>
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || !Number.isSafeInteger(item.unitPrice) ||
        item.unitPrice <= 0 || item.lineTotal !== item.quantity * item.unitPrice) ||
      checkoutItems.reduce((sum, item) => sum + item.lineTotal, 0) !== total) {
    throw new Error("Invalid saved pricing for a customer PDF.");
  }
  const reference = visibleOrderReference(order);
  const pages = [];
  let page, y;
  const rect = (x, top, w, h, colour) => page.push([colour, "rg", x, 595 - top - h, w, h, "re f"].join(" "));
  function text(value, x, top, size, font = 1, colour = navy) {
    const safe = printable(value).replace(/[\\()]/g, "\\$&");
    page.push("BT /F" + font + " " + size + " Tf " + colour + " rg " + x + " " + (595 - top) + " Td (" + safe + ") Tj ET");
  }
  function price(pence, end, top, size, font, colour) {
    const value = money(pence);
    // Helvetica digits and pound sign are 556 units wide, decimal point 278.
    text(value, (end - (value.length - 0.5) * 0.556 * size).toFixed(2), top, size, font, colour);
  }
  function startPage() {
    page = [];
    pages.push(page);
    rect(0, 0, 420, 78, navy);
    rect(0, 78, 420, 2, gold);
    // Crown motif from the café's wordmark.
    page.push("q " + gold + " RG 2.4 w 1 J 1 j 25 563 m 29 573 l 36 563 l 43 573 l 47 563 l S 24 559 m 48 559 l S Q");
    text("Café Elite", 57, 39, 26, 3, white);
    text("33 High Street, Leominster HR6 8LZ", 24, 59, 9.5, 1, white);
    text(paid ? "Payment receipt" : "Order summary", 222, 32, 13, 2, gold);
    text("#" + reference, 222, 57, reference.length > 10 ? 8 : 19, 2, white);
    text("ORDERED", 24, 105, 8, 2, muted);
    text("COLLECTION", 174, 105, 8, 2, muted);
    text("PAYMENT", 268, 105, 8, 2, muted);
    text(receiptDate(order.createdAt), 24, 123, 11, 2);
    text(order.collectionTime, 174, 123, 13, 2);
    text(paid ? "Paid online" : "Pay on collection", 268, 123, 11, 2, paid ? "0.05 0.39 0.29" : "0.56 0.29 0.04");
    rect(24, 144, 372, 0.8, navy);
    for (const [title, x] of [["QTY", 24], ["ITEM", 58], ["EACH", 279], ["TOTAL", 370]]) text(title, x, 160, 8, 2, muted);
    rect(24, 168, 372, 0.6, line);
    y = 168;
  }
  startPage();
  checkoutItems.forEach((item, index) => {
    const names = wrap(item.name || item.displayName || "", 11, 205);
    const details = wrap(item.details || "", 9.5, 205);
    const height = 21 + names.length * 14 + details.length * 12;
    const last = index === checkoutItems.length - 1;
    const needed = height + (last ? (discount ? 88 : 66) : 0);
    if (!names.length || needed > 362) throw new Error("Invalid saved product text.");
    if (y + needed > 530) startPage();
    text(item.quantity, 24, y + 21, 11, 2);
    price(item.unitPrice, 301, y + 21, 10.5, 1, muted);
    price(item.lineTotal, 396, y + 21, 11, 2, navy);
    let baseline = y + 21;
    for (const name of names) {
      text(name, 58, baseline, 11, 2);
      baseline += 14;
    }
    for (const detail of details) {
      text(detail, 58, baseline, 9.5, 1, muted);
      baseline += 12;
    }
    y += height;
    rect(24, y, 372, 0.6, line);
  });
  if (discount) {
    text("Deal savings of " + money(discount) + " included in the prices above.", 24, y + 18, 10, 1, muted);
    y += 22;
  }
  rect(24, y + 14, 372, 45, "0.98 0.95 0.88");
  text(paid ? "Total paid" : "Amount due at collection", 36, y + 42, 13, 2);
  price(total, 384, y + 43, 18, 2, navy);
  pages.forEach((commands, i) => {
    page = commands;
    rect(24, 542, 372, 0.6, line);
    text("Please give your order number when you collect.", 24, 560, 10, 2);
    text("CAFFE ELITE LTD · Company No. 16996277 · London local time", 24, 576, 8.5, 1, muted);
    text("Page " + (i + 1) + " of " + pages.length, 340, 576, 8.5, 1, muted);
  });
  return serializePdf(pages);
}
