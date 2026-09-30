import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWaalaxy } from "../src/linkedin/waalaxy.js";

const rows = [
  ["Date", "Accepted", "Sent"],
  ["Mon Aug 31 2026", "5", "95"],
  ["Tue Sep 01 2026", "1", "98"],
  ["Wed Sep 02 2026", "0", "0"],
];

test("parseWaalaxy: daily sent/accepted keyed by ISO date", () => {
  assert.deepEqual(parseWaalaxy(rows)?.outreachDaily, {
    "2026-08-31": { sent: 95, accepted: 5 },
    "2026-09-01": { sent: 98, accepted: 1 },
    "2026-09-02": { sent: 0, accepted: 0 },
  });
});

test("parseWaalaxy: not a Waalaxy file → null; bad rows skipped", () => {
  assert.equal(parseWaalaxy([["Name", "Url"]]), null);
  assert.equal(parseWaalaxy([]), null);
  const withJunk = [...rows, ["Total", "6", "193"], ["", "", ""]];
  assert.equal(Object.keys(parseWaalaxy(withJunk)!.outreachDaily).length, 3);
});
