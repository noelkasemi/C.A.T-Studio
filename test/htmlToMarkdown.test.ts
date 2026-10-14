import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownToHtml } from "../src/article/markdown.js";
import { htmlToMarkdown } from "../src/article/htmlToMarkdown.js";

const brief = `> **Not in the research (1):** the brief names these figures.
> - $23,000 limit

# Brief: Family management company

## Snapshot
| Row | Value |
| --- | --- |
| Primary keyword | family management company |
| Search intent | informational |

### H2 | What is a family management company? | 42
- **Keyword(s):** family management company (4,400)
- **Internal link:** Anchor: "estate planning basics" | Sentence: "Start with [estate planning basics](https://example.com/estate) today." | https://example.com/estate
- **Notes:** a note with a * star

---

## Writer checklist
1. Heading lengths
2. First sentences answer the heading

Plain paragraph with **bold** and *italic* and \`code\`.`;

test("html to markdown: markdown -> html -> markdown -> html is stable", () => {
  const html = markdownToHtml(brief);
  assert.equal(markdownToHtml(htmlToMarkdown(html)), html);
});

test("html to markdown: what a contenteditable produces", () => {
  const md = htmlToMarkdown(
    `<div><h2>Title&nbsp;here</h2></div>bare text<div>second <b>bold </b>word</div><ul><li>one</li><li><div>two</div></li></ul>` +
      `<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1 | 2</td><td></td></tr></tbody></table>`,
  );
  assert.equal(md, "## Title here\n\nbare text\n\nsecond **bold** word\n\n- one\n- two\n\n| A | B |\n| --- | --- |\n| 1 / 2 |  |");
});

test("html to markdown: empty editor gives empty text", () => {
  assert.equal(htmlToMarkdown("<div><br></div><p>&nbsp;</p>"), "");
});
