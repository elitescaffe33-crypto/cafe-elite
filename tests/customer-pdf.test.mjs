import test from "node:test";
import assert from "node:assert/strict";
import { normaliseAndPriceOrder } from "../order-catalogue.mjs";
import { createCustomerPdf } from "../customer-pdf.mjs";

function order() {
  const pricing = normaliseAndPriceOrder({ items: [
    { productId: "pasta-tomato-pasta", quantity: 2 },
    { productId: "pasta-chicken-tomato", quantity: 1 },
  ] });
  pricing.checkoutItems[1].ingredientNotice = "PRIVATE-INGREDIENT-NOTICE";
  return {
    id: "00000000-0000-4000-8000-000000000000", orderNumber: 10042,
    createdAt: "2026-07-08T09:31:00Z", collectionTime: "11:20",
    type: "paid-online", paymentState: "paid", status: "paid", pricing,
    customerName: "PRIVATE-NAME", phone: "07000000000", email: "private@example.invalid",
    notes: "PRIVATE-ALLERGY", message: "PRIVATE-STAFF-MESSAGE",
  };
}

test("paid receipt uses London time, the public reference and final deal prices only", () => {
  const saved = order();
  const bytes = createCustomerPdf(saved);
  assert.ok(Buffer.isBuffer(bytes));
  assert.deepEqual(createCustomerPdf(saved), bytes);
  const pdf = bytes.toString("latin1");
  for (const text of ["Paid online", "10042", "10:31", "11:20", "Classic Pasta Deal", "2 x Tomato Pasta",
    "Chicken Tomato Pasta", "£11.99", "£8.99", "£20.98"]) assert.ok(pdf.includes(text), text);
  assert.doesNotMatch(pdf, /Pay on collection|£18\.99|VAT invoice/i);
  for (const secret of [saved.id, saved.customerName, saved.phone, saved.email, saved.notes, saved.message,
    saved.pricing.checkoutItems[1].ingredientNotice]) assert.ok(!pdf.includes(secret));
});

test("collection summary never confirms payment and escapes PDF string delimiters", () => {
  const saved = { ...order(), type: "pay-on-collection", paymentState: "pay_on_collection", status: "pending" };
  saved.pricing.checkoutItems[1].name = "Café (small) \\ extra";
  const pdf = createCustomerPdf(saved).toString("latin1");
  assert.match(pdf, /Pay on collection/i);
  assert.ok(pdf.includes("Café \\(small\\) \\\\ extra"));
  assert.match(pdf, /£20\.98/);
  assert.doesNotMatch(pdf, /Paid online|Amount paid|VAT invoice/i);
});

test("cancelled, unpaid online and inconsistent orders cannot generate receipts", () => {
  const saved = order();
  for (const overrides of [
    { status: "cancelled" }, { type: "online", paymentState: "pending_online" },
    { paymentState: "failed" }, { type: "pay-on-collection" },
    { pricing: { ...saved.pricing, total: saved.pricing.total + 1 } },
    { pricing: { ...saved.pricing, currency: "usd" } },
  ]) assert.throws(() => createCustomerPdf({ ...saved, ...overrides }));
});

test("large orders paginate with no lost lines and correct PDF cross-reference byte offsets", () => {
  const saved = order();
  const checkoutItems = Array.from({ length: 50 }, (_, index) => ({
    name: "Coffee-" + String(index).padStart(2, "0"), details: "Oat milk + vanilla syrup",
    quantity: 1, unitPrice: 320, lineTotal: 320,
  }));
  saved.pricing = { checkoutItems, subtotal: 16000, discount: 0, total: 16000, currency: "gbp" };
  const pdf = createCustomerPdf(saved).toString("latin1");
  assert.match(pdf, /^%PDF-/);
  assert.ok((pdf.match(/\/Type\s*\/Page\b/g) || []).length > 1);
  assert.deepEqual(pdf.match(/Coffee-\d{2}/g), checkoutItems.map(item => item.name));
  assert.match(pdf, /£160\.00/);
  const [, offset] = pdf.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  const [tag, section, free, ...entries] = pdf.slice(Number(offset)).split(/\r?\n/);
  assert.equal(tag, "xref");
  assert.match(free, /^0000000000 65535 f/);
  const count = Number(section.split(" ")[1]);
  assert.ok(count > 1);
  for (let id = 1; id < count; id++) {
    const position = Number(entries[id - 1].slice(0, 10));
    assert.ok(pdf.startsWith(id + " 0 obj", position), "PDF object " + id);
  }
});
