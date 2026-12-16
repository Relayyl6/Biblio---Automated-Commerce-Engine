// Tests for the deterministic order state machine — the control plane that
// approves/rejects every order transition. These cover the legal happy path,
// the amount-match guard (the financial safety rule), and that every illegal
// (state, event) pairing throws TransitionError.

import { describe, it, expect } from "vitest";
import { transition, TransitionError } from "./orderStateMachine";
import type { OrderState, OrderEvent } from "@ace/shared/types";

const items = [{ sku: "BLK-001", name: "Black Gown", quantity: 2, unitPrice: 15000 }];

const noOrder: OrderState = { status: "no_order" };
const draft: OrderState = { status: "draft", orderId: "o1", items, quotedTotal: 28500 };
const awaiting: OrderState = {
  status: "awaiting_payment",
  orderId: "o1",
  items,
  total: 28500,
  virtualAccountNumber: "9876543210",
  expiresAt: 9_999_999_999_999,
};
const verified: OrderState = {
  status: "payment_verified",
  orderId: "o1",
  items,
  total: 28500,
  paidAt: 123456789,
};
const readyForPickup: OrderState = {
  status: "ready_for_pickup",
  orderId: "o1",
  items,
  total: 28500,
  paidAt: 123456789,
  pickupCode: "PK-12345",
  pickupAddress: "Shop 14, Alaba Market, Lagos",
};
const outForDelivery: OrderState = {
  status: "out_for_delivery",
  orderId: "o1",
  items,
  riderTrackingUrl: "track.me/r1",
};
const delivered: OrderState = {
  status: "delivered",
  orderId: "o1",
};
const cancelled: OrderState = { status: "cancelled", orderId: "o1", reason: "customer request" };

const quoteCreated: OrderEvent = { type: "QUOTE_CREATED", orderId: "o1", items, total: 28500 };

describe("transition — happy path (the full delivery order lifecycle)", () => {
  it("no_order + QUOTE_CREATED → draft", () => {
    const next = transition(noOrder, quoteCreated);
    expect(next.status).toBe("draft");
    if (next.status === "draft") {
      expect(next.orderId).toBe("o1");
      expect(next.quotedTotal).toBe(28500);
    }
  });

  it("draft + PAYMENT_LINK_ISSUED → awaiting_payment (carries items/total forward)", () => {
    const next = transition(draft, {
      type: "PAYMENT_LINK_ISSUED",
      virtualAccountNumber: "9876543210",
      expiresAt: 123,
    });
    expect(next.status).toBe("awaiting_payment");
    if (next.status === "awaiting_payment") {
      expect(next.virtualAccountNumber).toBe("9876543210");
      expect(next.total).toBe(28500);
      expect(next.items).toEqual(items);
    }
  });

  it("awaiting_payment + PAYMENT_CONFIRMED (exact) → payment_verified", () => {
    const next = transition(awaiting, { type: "PAYMENT_CONFIRMED", amount: 28500, paidAt: 123456789 });
    expect(next.status).toBe("payment_verified");
    if (next.status === "payment_verified") expect(next.paidAt).toBe(123456789);
  });

  it("payment_verified + RIDER_ASSIGNED → out_for_delivery", () => {
    const next = transition(verified, { type: "RIDER_ASSIGNED", trackingUrl: "track.me/r1" });
    expect(next.status).toBe("out_for_delivery");
    if (next.status === "out_for_delivery") expect(next.riderTrackingUrl).toBe("track.me/r1");
  });

  it("out_for_delivery + DELIVERY_CONFIRMED → delivered", () => {
    const next = transition(outForDelivery, { type: "DELIVERY_CONFIRMED" });
    expect(next.status).toBe("delivered");
  });
});

describe("transition — store pickup happy path", () => {
  it("payment_verified + ORDER_READY_FOR_PICKUP → ready_for_pickup", () => {
    const next = transition(verified, {
      type: "ORDER_READY_FOR_PICKUP",
      pickupCode: "PK-12345",
      pickupAddress: "Shop 14, Alaba Market, Lagos",
    });
    expect(next.status).toBe("ready_for_pickup");
    if (next.status === "ready_for_pickup") {
      expect(next.pickupCode).toBe("PK-12345");
      expect(next.pickupAddress).toBe("Shop 14, Alaba Market, Lagos");
    }
  });

  it("ready_for_pickup + PICKUP_CONFIRMED → delivered", () => {
    const next = transition(readyForPickup, {
      type: "PICKUP_CONFIRMED",
      pickupCode: "PK-12345",
    });
    expect(next.status).toBe("delivered");
  });

  it("payment_verified + direct PICKUP_CONFIRMED → delivered", () => {
    const next = transition(verified, {
      type: "PICKUP_CONFIRMED",
      pickupCode: "PK-12345",
    });
    expect(next.status).toBe("delivered");
  });

  it("ready_for_pickup + ORDER_CANCELLED → cancelled", () => {
    const next = transition(readyForPickup, {
      type: "ORDER_CANCELLED",
      reason: "customer requested cancellation",
    });
    expect(next.status).toBe("cancelled");
  });
});

describe("transition — re-quoting", () => {
  it("draft + QUOTE_CREATED stays draft with new figures", () => {
    const reItems = [{ sku: "BLK-001", name: "Black Gown", quantity: 3, unitPrice: 15000 }];
    const next = transition(draft, { type: "QUOTE_CREATED", orderId: "o1", items: reItems, total: 42000 });
    expect(next.status).toBe("draft");
    if (next.status === "draft") expect(next.quotedTotal).toBe(42000);
  });
});

describe("transition — the amount-match guard (financial safety)", () => {
  it("rejects underpayment: paid < total throws TransitionError", () => {
    expect(() => transition(awaiting, { type: "PAYMENT_CONFIRMED", amount: 20000, paidAt: 123 })).toThrow(
      TransitionError,
    );
  });

  it("accepts overpayment: paid > total advances (handler classifies the excess)", () => {
    const next = transition(awaiting, { type: "PAYMENT_CONFIRMED", amount: 30000, paidAt: 123 });
    expect(next.status).toBe("payment_verified");
    if (next.status === "payment_verified") expect(next.paidAt).toBe(123);
  });

  it("underpayment error carries fromStatus + eventType for debugging", () => {
    try {
      transition(awaiting, { type: "PAYMENT_CONFIRMED", amount: 1, paidAt: 123 });
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(TransitionError);
      const te = e as TransitionError;
      expect(te.fromStatus).toBe("awaiting_payment");
      expect(te.eventType).toBe("PAYMENT_CONFIRMED");
    }
  });
});

describe("transition — cancellation is allowed pre-terminal", () => {
  it.each([
    ["draft", draft],
    ["awaiting_payment", awaiting],
    ["payment_verified", verified],
    ["ready_for_pickup", readyForPickup],
    ["out_for_delivery", outForDelivery],
  ] as const)("%s + ORDER_CANCELLED → cancelled", (_label, state) => {
    const next = transition(state, { type: "ORDER_CANCELLED", reason: "customer changed mind" });
    expect(next.status).toBe("cancelled");
    if (next.status === "cancelled") expect(next.reason).toBe("customer changed mind");
  });

  it("no_order + ORDER_CANCELLED is illegal (nothing to cancel)", () => {
    expect(() => transition(noOrder, { type: "ORDER_CANCELLED", reason: "no" })).toThrow(TransitionError);
  });
});

describe("transition — terminal states reject everything", () => {
  const everyEvent: OrderEvent[] = [
    quoteCreated,
    { type: "PAYMENT_LINK_ISSUED", virtualAccountNumber: "1", expiresAt: 1 },
    { type: "PAYMENT_CONFIRMED", amount: 1, paidAt: 123 },
    { type: "ORDER_READY_FOR_PICKUP", pickupCode: "PK-1", pickupAddress: "Store" },
    { type: "PICKUP_CONFIRMED", pickupCode: "PK-1" },
    { type: "RIDER_ASSIGNED", trackingUrl: "1" },
    { type: "DELIVERY_CONFIRMED" },
    { type: "ORDER_CANCELLED", reason: "no" },
  ];

  it.each(everyEvent.map((e) => [e.type, e] as const))(
    "delivered rejects %s",
    (_t, event) => {
      expect(() => transition(delivered, event)).toThrow(TransitionError);
    },
  );

  it.each(everyEvent.map((e) => [e.type, e] as const))(
    "cancelled rejects %s",
    (_t, event) => {
      expect(() => transition(cancelled, event)).toThrow(TransitionError);
    },
  );
});

describe("transition — representative illegal pairings", () => {
  it("no_order cannot receive a payment", () => {
    expect(() => transition(noOrder, { type: "PAYMENT_CONFIRMED", amount: 1, paidAt: 1 })).toThrow(
      TransitionError,
    );
  });
  it("draft cannot be RIDER_ASSIGNED (must be paid first)", () => {
    expect(() => transition(draft, { type: "RIDER_ASSIGNED", trackingUrl: "track.me" })).toThrow(TransitionError);
  });
  it("awaiting_payment cannot be DELIVERED", () => {
    expect(() => transition(awaiting, { type: "DELIVERY_CONFIRMED" })).toThrow(
      TransitionError,
    );
  });
  it("payment_verified cannot re-confirm payment", () => {
    expect(() => transition(verified, { type: "PAYMENT_CONFIRMED", amount: 28500, paidAt: 123 })).toThrow(
      TransitionError,
    );
  });
});

describe("transition — Phase 1 exception & review states", () => {
  it("RIDER_CANCELLED reverts out_for_delivery back to payment_verified preserving financials", () => {
    const dispatched = transition(verified, {
      type: "RIDER_ASSIGNED",
      trackingUrl: "https://track.fez/123",
      dispatchId: "disp_1",
      provider: "fez",
    });
    expect(dispatched.status).toBe("out_for_delivery");

    const reverted = transition(dispatched, {
      type: "RIDER_CANCELLED",
      reason: "rider_no_show",
      dispatchId: "disp_1",
    });
    expect(reverted.status).toBe("payment_verified");
    if (reverted.status === "payment_verified") {
      expect(reverted.total).toBe(28500);
      expect(reverted.items).toHaveLength(1);
    }
  });

  it("FLAGGED_FOR_REVIEW moves non-terminal states to needs_review and REVIEW_RESOLVED restores cleanly", () => {
    const flagged = transition(verified, {
      type: "FLAGGED_FOR_REVIEW",
      reason: "quote_variance_exceeded",
      flaggedAt: 999999,
    });
    expect(flagged.status).toBe("needs_review");
    if (flagged.status === "needs_review") {
      expect(flagged.previousStatus).toBe("payment_verified");
      expect(flagged.total).toBe(28500);
    }

    expect(() =>
      transition(flagged, { type: "RIDER_ASSIGNED", trackingUrl: "https://track.me" }),
    ).toThrow(TransitionError);

    const resolved = transition(flagged, {
      type: "REVIEW_RESOLVED",
      targetStatus: "payment_verified",
      resolutionNote: "Operator approved budget bump",
    });
    expect(resolved.status).toBe("payment_verified");
  });
});