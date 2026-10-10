import test from "node:test";
import assert from "node:assert/strict";
import { shapeNewsletter } from "../src/reports/shape.js";

const base = {
  sends: [{ id: "1", subject: "Issue", sendAt: "2026-09-02T10:00:00Z", recipients: 500, openRate: 0.5, clickRate: 0.01 }],
  prevSends: [],
  window: { start: "2026-09-01", end: "2026-09-30" },
  prevWindow: { start: "2026-08-01", end: "2026-08-31" },
  sessionsBySendId: {},
  subscribers: 600,
};
const growth = (s: ReturnType<typeof shapeNewsletter>) => s.metrics.find((m) => m.key === "netGrowth")!;

test("net growth: the value and a positive prior are both shown", () => {
  const m = growth(shapeNewsletter({ ...base, netGrowth: 2, priorNetGrowth: 10 }));
  assert.equal(m.value, 2);
  assert.equal(m.prior, 10);
});

test("net growth: a zero or negative prior gives no comparison (a recovery must not read as a fall)", () => {
  assert.equal(growth(shapeNewsletter({ ...base, netGrowth: 4, priorNetGrowth: 0 })).prior, null);
  assert.equal(growth(shapeNewsletter({ ...base, netGrowth: 4, priorNetGrowth: -3 })).prior, null);
});

test("net growth: unknown stays unknown, and a real zero is kept as zero", () => {
  assert.equal(growth(shapeNewsletter({ ...base, netGrowth: null, priorNetGrowth: null })).value, null);
  assert.equal(growth(shapeNewsletter({ ...base, netGrowth: 0, priorNetGrowth: null })).value, 0);
});
