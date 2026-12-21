import test from "node:test";
import assert from "node:assert/strict";
import { createOrderService } from "../order-service.mjs";
import { createCustomerPdf } from "../customer-pdf.mjs";
import { menuData } from "../menu-data.mjs";
import { defaultSiteSettings } from "../site-settings.mjs";

const id = "a515e44c-725b-4f7e-992e-648387ce1cc6";
const request = (collectionTime = "ASAP") => ({
  attemptId: id, items: [{ productId: "pasta-tomato-pasta", quantity: 1 }],
  customer: { name: "Guest", phone: "07000000000", email: "guest@example.invalid", collectionTime },
});
const session = {
  id: "cs_test_pickup", mode: "payment", url: "https://checkout.stripe.com/test",
  metadata: { order_id: id, source: "CAFE ELITE website" }, client_reference_id: id,
  currency: "gbp", amount_total: 699, payment_status: "paid",
};

function fixture(clock = "2026-12-21T10:00:20Z") {
  const state = { clock, inserts: 0, sessions: 0, staff: [], pdfs: [] };
  state.service = createOrderService({
    store: {
      get: async () => state.order,
      list: async () => state.order ? [state.order] : [],
      insert: async order => { state.inserts++; return state.order = { ...order, orderNumber: 10042 }; },
      cas: async (prev, next) => prev.revision === state.order.revision ? (state.order = next) : null,
    },
    origin: "https://example.invalid", now: () => new Date(state.clock),
    loadSettings: async () => defaultSiteSettings, buildMenuData: () => menuData,
    createStripeSession: async () => { state.sessions++; return session; },
    notify: async mail => state.staff.push(mail.text),
    sendCustomerReceipt: async order => state.pdfs.push(createCustomerPdf(order).toString("latin1")),
  });
  return state;
}

for (const mode of ["collection", "checkout"]) {
  test(`${mode} resolves ASAP once, including retries, staff notification and customer PDF`, async () => {
    const f = fixture(), { service } = f;
    const first = await service[mode](request());
    assert.equal(first.orderId, id);
    assert.equal(f.order.collectionTime, "10:16");
    f.clock = "2026-12-21T10:06:00Z";
    assert.deepEqual(await service[mode](request()), first);
    assert.equal(f.inserts, 1);
    assert.equal(f.sessions, mode === "checkout" ? 1 : 0);
    if (mode === "checkout") {
      await service.event({ id: "evt_pickup", type: "checkout.session.completed", data: { object: session } });
    }
    const result = mode === "checkout" ? await service.paymentStatus(session) : first;
    assert.equal(result.orderReference, "10042");
    assert.equal(result.collectionTime, "10:16");
    await service.drainNotifications();
    assert.equal(f.staff.length, 1);
    assert.equal(f.pdfs.length, 1);
    for (const document of [f.staff[0], f.pdfs[0]]) {
      assert.match(document, /10:16/);
      assert.doesNotMatch(document, /ASAP/);
    }
  });

  test(`${mode} rejects a 14m40s lead and keeps a later explicit choice`, async () => {
    const f = fixture();
    await assert.rejects(f.service[mode](request("10:15")), { status: 422 });
    assert.equal(f.inserts + f.sessions, 0);
    await f.service[mode](request("10:45"));
    assert.equal(f.order.collectionTime, "10:45");
  });

  test(`${mode} respects London's Sunday summer cutoff and holiday closures`, async () => {
    const last = fixture("2026-07-19T13:45:00Z");
    await last.service[mode](request());
    assert.equal(last.order.collectionTime, "15:00");
    for (const date of ["2026-07-19T13:45:00.001Z", "2026-12-25T12:00:00Z"]) {
      const closed = fixture(date);
      await assert.rejects(closed.service[mode](request()), { status: 403 });
      assert.equal(closed.inserts + closed.sessions, 0);
    }
  });
}
