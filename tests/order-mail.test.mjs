import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createOrderMailer } from "../order-mail.mjs";
import { normaliseAndPriceOrder } from "../order-catalogue.mjs";
import { createCustomerPdf } from "../customer-pdf.mjs";

const saved = {
  id: "b515e44c-725b-4f7e-992e-648387ce1cc6", orderNumber: 10358,
  type: "paid-online", paymentState: "paid", status: "paid",
  createdAt: "2026-12-21T12:26:00.000Z", collectionTime: "13:00",
  email: "guest+pdf@example.invalid", customerName: "PRIVATE-NAME", phone: "07000000000",
  notes: "PRIVATE-NOTE", message: "PRIVATE-MESSAGE",
  pricing: normaliseAndPriceOrder({items:[{ productId: "pasta-tomato-pasta", quantity: 2 }]}),
};
const staffEmail = "staff@example.invalid";
const sender = "Café Elite <orders@example.invalid>";
function fixture({ safety = {}, status = 200 } = {}) {
  const calls = [];
  const mailer = createOrderMailer({
    safety, from: sender, staffEmail, apiKey: "test-only",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      calls.push({ message: JSON.parse(init.body), key: init.headers["Idempotency-Key"] });
      return Response.json(status === 200 ? { id: "synthetic" } : { message: saved.email }, { status });
    },
  });
  return { ...mailer, calls };
}

test("customer messages attach one correct PDF, separated from private staff delivery", async () => {
  for (const paid of [true, false]) {
    const order = paid ? saved : { ...saved, status: "pending", paymentState: "pay_on_collection", type: "pay-on-collection" };
    const { calls, notify, sendCustomerReceipt } = fixture();
    await notify({ subject: "Staff order", text: order.notes, idempotencyKey: "order-notification-" + order.id, to: order.email });
    await sendCustomerReceipt(order);
    await sendCustomerReceipt({ ...order, revision: 9, customerReceiptAttempts: 2 });
    const [staff, first, retry] = calls;
    assert.deepEqual(staff.message, { from: sender, to: [staffEmail], subject: "Staff order", text: order.notes });
    assert.deepEqual(first, retry);
    assert.equal(first.key, "customer-receipt-" + order.id);
    assert.notEqual(first.key, staff.key);
    const { message } = first;
    assert.equal(message.from, sender);
    assert.deepEqual(message.to, [saved.email]);
    assert.deepEqual(Object.keys(message).sort(), ["attachments", "from", "subject", "text", "to"]);
    assert.match(message.subject, /Café Elite .*#10358/);
    assert.match(message.text, /21 Dec 2026 at 13:00/);
    assert.match(message.text, paid ? /Paid online: £11.99/ : /Pay on collection: £11.99. No online payment/);
    assert.equal(message.attachments.length, 1);
    const [attachment] = message.attachments;
    assert.match(attachment.filename, /^Cafe-Elite-(receipt|order)-10358\.pdf$/);
    const bytes = Buffer.from(attachment.content, "base64");
    assert.deepEqual(bytes, createCustomerPdf(order));
    const delivered = message.text + message.subject + bytes.toString("latin1");
    for (const omitted of [order.id, order.notes, order.message, order.customerName, order.phone, order.email, staffEmail]) {
      assert.equal(delivered.includes(omitted), false);
    }
  }
});

test("no transport for staging, cancelled orders, incomplete payments or invalid recipients", async () => {
  const { calls, sendCustomerReceipt } = fixture();
  for (const overrides of [{ status: "cancelled" }, { paymentState: "pending_online" }, { email: "" },
    { email: "first@example.invalid,second@example.invalid" }]) {
    await assert.rejects(sendCustomerReceipt({ ...saved, ...overrides }));
  }
  assert.equal(calls.length, 0);
  const disabled = fixture({ safety: { staging: true, notificationsDisabled: true } });
  await assert.rejects(disabled.sendCustomerReceipt(saved));
  await assert.rejects(disabled.notify({ subject: "Test", text: "Test", idempotencyKey: "test" }));
  assert.equal(disabled.calls.length, 0);
});

test("provider failures do not expose the submitted email or substitute a different recipient", async () => {
  const { calls, sendCustomerReceipt } = fixture({ status: 429 });
  await assert.rejects(sendCustomerReceipt(saved), err => err.message.includes("429") && !err.message.includes(saved.email));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].message.to, [saved.email]);
});

test("email stays optional, with consistent checkout, privacy and ordering information", async () => {
  const page = async name => readFile(new URL("../" + name, import.meta.url), "utf8");
  const form = await page("index.html");
  const field = form.match(/<input name="email"[^>]+>/)[0];
  assert.doesNotMatch(field, /required/);
  assert.match(field, /emailReceiptHint/);
  for (const body of [form, await page("privacy.html"), await page("terms.html")]) {
    assert.match(body, /PDF receipt/);
    assert.match(body, /order summary/i);
    assert.doesNotMatch(body, /do not currently promise an automatic|does not itself mean an automated/);
  }
});
