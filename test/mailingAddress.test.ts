import { test } from "node:test";
import assert from "node:assert/strict";
import { MAILING_ADDRESS, withMailingAddress } from "../src/kit/template.js";

// The footer text exactly as the two Kit wireframe broadcasts carry it.
const NEW = 'line-height:1.5">Thrive Retirement Specialists<br/>3319 Greenfield #148 · Dearborn, MI 48120 · USA<br/><a href="{{ unsubscribe_url }}">Unsubscribe</a>';
const OLD = 'class="">Thrive Retirement Specialists<br/>3319 Greenfield #148 · Dearborn, MI 48120 · USA<br/>​<a href="{{ unsubscribe_url }}">Unsubscribe</a>';

test("withMailingAddress: both wireframe footers get the Royal Oak address, and nothing else changes", () => {
  for (const html of [NEW, OLD]) {
    const out = withMailingAddress(html);
    assert.ok(out.includes(`Thrive Retirement Specialists<br/>${MAILING_ADDRESS}<br/>`));
    assert.ok(!out.includes("Greenfield") && !out.includes("Dearborn"));
    assert.equal(out.replace(MAILING_ADDRESS, "3319 Greenfield #148 · Dearborn, MI 48120 · USA"), html);
  }
  assert.equal(MAILING_ADDRESS, "220 S. Main St., Suite 321 · Royal Oak, MI 48067 · USA");
});

test("withMailingAddress: already-correct HTML and unrelated text with a middot are left alone", () => {
  assert.equal(withMailingAddress(NEW.replace("3319 Greenfield #148 · Dearborn, MI 48120 · USA", MAILING_ADDRESS)), withMailingAddress(NEW));
  const other = "<p>Read more · 5 min · USA</p>";
  assert.equal(withMailingAddress(other), other);
});
