import test from "node:test";
import assert from "node:assert/strict";
import { createOrderService } from "../order-service.mjs";
import { fromRow, toRow } from "../order-store.mjs";
import { menuData } from "../menu-data.mjs";
import { defaultSiteSettings } from "../site-settings.mjs";

const id = "b515e44c-725b-4f7e-992e-648387ce1cc6";
const address = "guest+order@example.invalid";
const request = (email = address) => ({
  attemptId: id,
  customer: { name: "Test Guest", phone: "07000000000", email, collectionTime: "11:00" },
  items: [{ productId: "pasta-tomato-pasta", quantity: 1 }],
});
const session = {
  id: "cs_test_synthetic1", url: "https://checkout.stripe.com/test", mode: "payment",
  metadata: { order_id: id, source: "CAFE ELITE website" }, client_reference_id: id,
  currency: "gbp", amount_total: 699, payment_status: "paid",
  customer_email: "stripe-only@example.invalid",
};
const event = (type = "checkout.session.completed", overrides = {}, eventId = "evt_1") => ({
  id: eventId, type, livemode: false, data: { object: { ...session, ...overrides } },
});

function fixture({ failStaff = false, failCustomer = false, failSave = false, ...options } = {}) {
  const staff = [], receipts = [];
  // Round-trip through the production row format, including the server assigned number.
  let row;
  const read = () => fromRow(structuredClone(row));
  function save(order) {
    row = { ...toRow(structuredClone(order)), order_number: 10042 };
    return read();
  }
  const store = {
    get: async () => read(),
    list: async () => row ? [read()] : [],
    insert: async order => {
      if (failSave) throw new Error("Order could not be saved");
      return row ? read() : save(order);
    },
    cas: async (previous, next) => previous.revision === row.revision ? save(next) : null,
  };
  const service = createOrderService({
    store, now: () => new Date("2026-12-21T10:00:00Z"),
    origin: "https://example.invalid", loadSettings: async () => defaultSiteSettings,
    buildMenuData: () => menuData, createStripeSession: async () => session, log: () => {},
    notify: async message => {
      staff.push(message);
      if (failStaff) throw new Error("Staff transport unavailable");
    },
    sendCustomerReceipt: async order => {
      receipts.push(structuredClone(order));
      if (failCustomer) throw new Error("Customer transport unavailable");
    },
    ...options,
  });
  return { service, staff, receipts, read, save };
}

test("collection uses the saved reference, recipient and price once across retries and concurrent drains", async () => {
  const { service, staff, receipts, read } = fixture();
  const payload = {
    ...request(), customerReceiptStatus: "sent", orderNumber: 88888, paymentState: "paid",
    pricing: { total: 1 }, email: "other@example.invalid",
  };
  assert.equal((await service.collection(payload)).orderReference, "10042");
  await Promise.all([service.collection(payload), service.drainNotifications(), service.drainNotifications()]);
  await assert.rejects(service.collection(request("someone@example.invalid")), error => error.status === 409);
  await service.drainNotifications();
  assert.equal(staff.length, 1);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].email, address);
  assert.equal(receipts[0].orderNumber, 10042);
  assert.equal(receipts[0].paymentState, "pay_on_collection");
  assert.equal(receipts[0].pricing.total, 699);
  assert.equal(read().customerReceiptStatus, "sent");
});

test("an unsuccessful order save cannot release a collection summary", async () => {
  const { service, receipts, staff } = fixture({ failSave: true });
  await assert.rejects(service.collection(request()), /could not be saved/);
  await service.drainNotifications();
  assert.equal(receipts.length, 0);
  assert.equal(staff.length, 0);
});

test("only a matching paid event releases a receipt, even after a browser status lookup or multiple webhooks", async () => {
  const { service, receipts, staff } = fixture();
  await service.checkout(request());
  assert.equal((await service.paymentStatus(session)).paid, false);
  await assert.rejects(service.event(event(undefined, { amount_total: 1 })), /does not match/);
  await service.event(event(undefined, { payment_status: "unpaid" }));
  await service.drainNotifications();
  assert.equal(receipts.length, 0);
  assert.equal(staff.length, 0);
  const paid = event("checkout.session.async_payment_succeeded", {}, "evt_2");
  await service.event(paid);
  await Promise.all([service.drainNotifications(), service.drainNotifications()]);
  await service.event(paid);
  await service.event(event("checkout.session.completed", {}, "evt_3"));
  await service.drainNotifications();
  assert.equal(staff.length, 1);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].type, "paid-online");
  assert.equal(receipts[0].paymentState, "paid");
  assert.equal(receipts[0].email, address);
});

test("leaving email blank never sends to a Stripe or payload address, and staff still receive orders", async () => {
  for (const mode of ["collection", "checkout"]) {
    const { service, staff, receipts } = fixture();
    await service[mode]({ ...request(""), email: address, customerReceiptStatus: "pending" });
    if (mode === "checkout") await service.event(event());
    await service.drainNotifications();
    assert.equal(staff.length, 1);
    assert.equal(receipts.length, 0);
  }
});

test("failed, cancelled and pre-release online orders never trigger customer mail", async () => {
  for (const kind of ["failed", "cancelled", "legacy"]) {
    const { service, receipts, read, save } = fixture();
    await service.checkout(request());
    const order = read();
    if (kind === "cancelled") order.status = "cancelled";
    if (kind === "legacy") delete order.customerReceiptStatus;
    save(order);
    await service.event(kind === "failed"
      ? event("checkout.session.async_payment_failed", { payment_status: "unpaid" })
      : event());
    await service.drainNotifications();
    assert.equal(receipts.length, 0, kind);
  }
});

test("notification switch blocks both channels", async () => {
  const { service, staff, receipts } = fixture({ notificationsDisabled: true });
  await service.collection(request());
  await service.drainNotifications();
  assert.equal(staff.length, 0);
  assert.equal(receipts.length, 0);
});

test("delivery failures do not undo a saved order or block the other channel", async () => {
  for (const options of [{ failCustomer: true }, { failStaff: true }]) {
    const { service, staff, receipts, read } = fixture(options);
    assert.equal((await service.collection(request())).ok, true);
    await service.drainNotifications();
    assert.equal(read().id, id);
    assert.equal(staff.length, 1);
    assert.equal(receipts.length, 1);
    if (!options.failStaff) assert.equal(read().notificationStatus, "sent");
    if (!options.failCustomer) assert.equal(read().customerReceiptStatus, "sent");
  }
});

test("a transient customer failure retries once due, without resending staff mail", async () => {
  let clock = Date.parse("2026-12-21T10:00:00Z");
  const calls = [];
  const { service, read, staff } = fixture({
    now: () => new Date(clock),
    sendCustomerReceipt: async order => {
      calls.push([order.id, order.email, order.pricing.total]);
      if (calls.length === 1) throw new Error("Temporary failure");
    },
  });
  await service.collection(request());
  await service.drainNotifications();
  clock = read().customerReceiptRetryAt - 1;
  await service.drainNotifications();
  assert.equal(calls.length, 1);
  clock++;
  await Promise.all([service.drainNotifications(), service.drainNotifications()]);
  assert.deepEqual(calls, [[id, address, 699], [id, address, 699]]);
  assert.equal(read().customerReceiptStatus, "sent");
  assert.equal(staff.length, 1);
});

test("customer retries stop after three attempts or before provider deduplication expires", async () => {
  for (const expired of [false, true]) {
    let clock = Date.parse("2026-12-21T10:00:00Z");
    const { service, read, receipts } = fixture({ now: () => new Date(clock), failCustomer: true });
    await service.collection(request());
    await service.drainNotifications();
    for (let i = 0; i < 3; i++) {
      clock += (expired ? 24 * 60 : 15) * 60_000;
      await service.drainNotifications();
    }
    assert.equal(receipts.length, expired ? 1 : 3);
    assert.equal(read().customerReceiptStatus, "failed_uncertain");
  }
});

test("customer email must be a single mailbox before the order is saved", async () => {
  const { service, receipts, read } = fixture();
  for (const value of ["a,b@example.invalid", "a;b@example.invalid", "<a@example.invalid>",
    address + ",second@example.invalid", address + "\r\nBcc: second@example.invalid"]) {
    await assert.rejects(service.collection(request(value)), /email/i);
  }
  assert.equal(read(), null);
  assert.equal(receipts.length, 0);
});
