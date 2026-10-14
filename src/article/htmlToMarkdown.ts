// The inverse of markdown.ts's markdownToHtml, for the visual brief editor: a person edits the formatted brief in the browser
// (contenteditable) and this turns their HTML back into the markdown the writer reads. Covers what the brief uses (headings, paragraphs,
// lists, pipe tables, quotes, rules, bold/italic/code/links) and tolerates what a contenteditable adds (divs, <b>, &nbsp;, bare text).
import * as cheerio from "cheerio";

type Node = ReturnType<ReturnType<typeof cheerio.load>["root"]>["contents"] extends () => cheerio.Cheerio<infer N> ? N : never;

const BLOCK = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "table", "blockquote", "hr", "div", "section", "article", "pre"]);

const clean = (s: string): string => s.replace(/ /g, " ").replace(/\s+/g, " ");

/** Keeps the marker tight against the words, so "bold " + "word" never becomes "** word**". */
function wrap(marker: string, inner: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
  return m[2] ? `${m[1]}${marker}${m[2]}${marker}${m[3]}` : inner;
}

export function htmlToMarkdown(html: string): string {
  const $ = cheerio.load(html, null, false);

  const inline = (nodes: Node[]): string => {
    let out = "";
    for (const n of nodes) {
      if (n.type === "text") {
        out += clean((n as any).data ?? "");
        continue;
      }
      if (n.type !== "tag") continue;
      const el = $(n);
      const tag = (n as any).name as string;
      const inner = inline(el.contents().toArray() as Node[]);
      if (tag === "b" || tag === "strong") out += wrap("**", inner);
      else if (tag === "i" || tag === "em") out += wrap("*", inner);
      else if (tag === "code") out += wrap("`", inner);
      else if (tag === "a" && el.attr("href")) out += `[${inner.trim()}](${el.attr("href")})`;
      else if (tag === "br") out += " ";
      else out += BLOCK.has(tag) ? ` ${inner} ` : inner;
    }
    return out;
  };
  const text = (el: cheerio.Cheerio<any>): string => inline(el.contents().toArray() as Node[]).replace(/\s+/g, " ").trim();

  const list = (el: cheerio.Cheerio<any>, ordered: boolean): string => {
    const lines: string[] = [];
    const walk = (ul: cheerio.Cheerio<any>) =>
      ul.children("li").each((_i, li) => {
        const item = $(li);
        const nested = item.children("ul, ol");
        const t = inline(item.contents().toArray().filter((c) => !(c.type === "tag" && ((c as any).name === "ul" || (c as any).name === "ol"))) as Node[]).replace(/\s+/g, " ").trim();
        if (t) lines.push(ordered ? `${lines.length + 1}. ${t}` : `- ${t}`);
        nested.each((_j, sub) => {
          walk($(sub)); // the brief has no nested lists: they are flattened
        });
      });
    walk(el);
    return lines.join("\n");
  };

  const table = (el: cheerio.Cheerio<any>): string => {
    const rows = el
      .find("tr")
      .toArray()
      .map((tr) =>
        $(tr)
          .children("th, td")
          .toArray()
          .map((c) => text($(c)).replace(/\|/g, "/")),
      )
      .filter((r) => r.length);
    if (!rows.length) return "";
    const width = rows[0].length;
    const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
    return [line(rows[0]), `| ${Array(width).fill("---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n");
  };

  const quote = (el: cheerio.Cheerio<any>): string => {
    const paras = blocks(el.contents().toArray() as Node[]);
    return paras.map((p) => p.split("\n").map((l) => `> ${l}`).join("\n")).join("\n>\n");
  };

  /** Block-level nodes to markdown chunks; bare text and inline tags between blocks become paragraphs. */
  function blocks(nodes: Node[]): string[] {
    const out: string[] = [];
    let run: Node[] = [];
    const flush = () => {
      const t = inline(run).replace(/\s+/g, " ").trim();
      if (t) out.push(t);
      run = [];
    };
    for (const n of nodes) {
      const tag = n.type === "tag" ? ((n as any).name as string) : "";
      if (!BLOCK.has(tag)) {
        run.push(n);
        continue;
      }
      flush();
      const el = $(n);
      let md = "";
      if (/^h[1-6]$/.test(tag)) {
        const t = text(el);
        md = t ? `${"#".repeat(Number(tag[1]))} ${t}` : "";
      } else if (tag === "ul" || tag === "ol") md = list(el, tag === "ol");
      else if (tag === "table") md = table(el);
      else if (tag === "blockquote") md = quote(el);
      else if (tag === "hr") md = "---";
      else if (tag === "p" || tag === "pre") md = text(el);
      else {
        out.push(...blocks(el.contents().toArray() as Node[])); // div / section: look inside
        continue;
      }
      if (md) out.push(md);
    }
    flush();
    return out;
  }

  return blocks($.root().contents().toArray() as Node[]).join("\n\n");
}
