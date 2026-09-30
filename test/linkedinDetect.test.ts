import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseUpload, readTableDefs, UnrecognizedFileError } from "../src/linkedin/detect.js";
import { seedPeople, matchPerson } from "../src/linkedin/people.js";

const xlsxBuf = (sheets: Record<string, (string | number)[][]>) => {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
};

test("parseUpload: Waalaxy CSV", () => {
  const csv = Buffer.from("Date,Accepted,Sent\nMon Aug 31 2026,5,95\n");
  assert.equal(parseUpload(csv, "invitations (2).csv").kind, "waalaxy");
});

test("parseUpload: profile workbook and page workbook are told apart", () => {
  const profile = xlsxBuf({
    DISCOVERY: [["Overall Performance", "9/3/2026 - 9/30/2026"], ["Impressions", "1"], ["Members reached", "1"]],
    ENGAGEMENT: [["Date", "Impressions", "Engagements"], ["9/3/2026", 1, 0]],
    FOLLOWERS: [["Total followers on 9/30/2026", 10], [], ["Date", "New followers"], ["9/3/2026", 1]],
  });
  assert.equal(parseUpload(profile, "AggregateAnalytics_John Troncoso_2026-09-03_2026-09-30.xlsx").kind, "profile");
  const page = xlsxBuf({ Metrics: [["x"], ["Date", "Impressions (total)"], ["09/01/2026", 5]], "All posts": [["x"], ["Post link"]] });
  assert.equal(parseUpload(page, "x_content_1.xlsx").kind, "page");
  const hollow = xlsxBuf({ Metrics: [["x"], ["Date"]], "All posts": [["x"], ["Post link"]] });
  assert.throws(() => parseUpload(hollow, "empty_content.xlsx"), UnrecognizedFileError); // right sheet names, no rows: an error, not a silent +0/0/0
});

test("parseUpload: unrecognized file lists what is expected", () => {
  const junk = xlsxBuf({ Sheet1: [["a", "b"], [1, 2]] });
  assert.throws(() => parseUpload(junk, "junk.xlsx"), (e) => e instanceof UnrecognizedFileError && /Waalaxy/.test(e.message) && /weekly/i.test(e.message));
});

test("readTableDefs: only tracker tables (Accepted column, any other headers), names and refs", () => {
  const files = {
    "xl/tables/table1.xml": { content: Buffer.from('<table ref="A1:D17" displayName="Week_of_April_21" name="Week_of_April_21"><tableColumns count="4"><tableColumn name="Name"/><tableColumn name="Link"/><tableColumn name="Accepted "/></tableColumns></table>') },
    "xl/tables/table2.xml": { content: Buffer.from('<table ref="A1:B3" name="Other"><tableColumns count="2"><tableColumn name="A"/><tableColumn name="B"/></tableColumns></table>') },
    "xl/sharedStrings.xml": { content: Buffer.from("x") },
  };
  assert.deepEqual(readTableDefs(files), [{ name: "Week_of_April_21", ref: "A1:D17" }]);
});

test("people: seeding and name matching against real export names", () => {
  const thrive = seedPeople("Thrive Retirement Specialists");
  assert.deepEqual(thrive.map((p) => p.name), ["Tony", "Mike"]);
  assert.equal(matchPerson(thrive, "Anthony Watson, CFA, CFP®, RICP®")?.name, "Tony");
  assert.equal(matchPerson(thrive, "Michael S_ Nemick, CFP®")?.name, "Mike");
  assert.equal(matchPerson(thrive, "Somebody Else"), null);
  assert.equal(matchPerson(thrive, null), null);
  assert.deepEqual(seedPeople("Troncoso").map((p) => p.name), ["John"]);
  assert.deepEqual(seedPeople("Acme"), []);
});
