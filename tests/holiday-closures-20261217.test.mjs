import test from "node:test";
import assert from "node:assert/strict";
import { defaultSiteSettings, getOrderingStatus, isHolidayClosure, upcomingHolidayClosures } from "../site-settings.mjs";
import { getCafeHours, getCollectionWindow } from "../collection-time.mjs";
import { createOrderService } from "../order-service.mjs";

const closedDates = ["2026-12-24", "2026-12-25", "2026-12-26", "2027-01-01"];
const ordinaryDates = ["2026-12-23", "2026-12-27", "2026-12-28", "2026-12-31", "2027-01-02", "2027-12-24"];
const noon = day => new Date(day + "T12:00:00Z");

test("holiday closures are exact London dates and normal hours return afterward", () => {
  for (const day of closedDates) {
    assert.equal(getOrderingStatus(noon(day)).isOpen, false, day);
    assert.equal(getCafeHours(noon(day)).label, "Closed today", day);
    assert.equal(getCafeHours(noon(day)).isOpen, false, day);
    assert.equal(getCollectionWindow(noon(day)).available, false, day);
  }
  for (const day of ordinaryDates) {
    assert.equal(getOrderingStatus(noon(day)).isOpen, true, day);
    assert.equal(getCafeHours(noon(day)).isOpen, true, day);
    assert.equal(getCollectionWindow(noon(day)).available, true, day);
  }
  for (const [iso, closed] of [
    ["2026-12-23T23:59:59Z", false], ["2026-12-24T00:00:00Z", true],
    ["2026-12-26T23:59:59Z", true], ["2026-12-27T00:00:00Z", false],
    ["2026-12-31T23:59:59Z", false], ["2027-01-01T00:00:00Z", true],
    ["2027-01-01T23:59:59Z", true], ["2027-01-02T00:00:00Z", false],
  ]) assert.equal(isHolidayClosure(new Date(iso)), closed, iso);
  assert.deepEqual(upcomingHolidayClosures(noon("2026-12-23")),
    ["24 December 2026", "25 December 2026", "26 December 2026", "1 January 2027"]);
  assert.deepEqual(upcomingHolidayClosures(noon("2027-01-01")), ["1 January 2027"]);
  assert.deepEqual(upcomingHolidayClosures(noon("2027-01-02")), []);
});

test("both server checkout paths reject new orders before storage or payment on each holiday", async () => {
  const forbid = () => assert.fail("Holiday checkout must not write an order, notify, or call Stripe.");
  for (const day of closedDates) {
    const service = createOrderService({
      store: { get: async () => null, create: forbid, update: forbid },
      loadSettings: async () => defaultSiteSettings,
      buildMenuData: forbid, createStripeSession: forbid, notify: forbid,
      origin: "https://example.invalid", now: () => noon(day),
    });
    const request = {
      attemptId: "b515e44c-725b-4f7e-992e-648387ce1cc6",
      customer: { name: "Synthetic Test", phone: "07000000000", collectionTime: "12:15" },
      items: [{ productId: "pasta-tomato-pasta", quantity: 1 }],
    };
    await assert.rejects(service.collection(request), /closed today for the holidays/);
    await assert.rejects(service.checkout(request), /closed today for the holidays/);
  }
});
