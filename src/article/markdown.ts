// Markdown helpers for the article writer: parse the writer's output format, render it to HTML (used for scoring,
// copy-as-rich-text and export), and a few text measurements. Pure functions, no I/O.

export type ArticleMeta = { titleTag: string; metaDescription: string; slug: string; altText: string[] };
export type ParsedDraft = { meta: ArticleMeta; body: string };

/**
 * The writer returns a small front-matter block, then the article in markdown:
 *   ---
 *   title_tag: ...
 *   meta_description: ...
 *   slug: ...
 *   alt: ...   (repeatable)
 *   ---
 *   # H1 ...
 * Anything before the block or after a stray code fence is tolerated.
 */
export function parseDraft(raw: string): ParsedDraft {
  const text = raw.replace(/\r\n/g, "\n").trim();
  const meta: ArticleMeta = { titleTag: "", metaDescription: "", slug: "", altText: [] };
  const m = text.match(/(?:^|\n)---\n([\s\S]*?)\n---\n/);
  let body = text;
  if (m && /(title_tag|meta_description|slug)\s*:/i.test(m[1])) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^\s*([a-z_]+)\s*:\s*(.*)$/i);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const val = kv[2].trim().replace(/^["']|["']$/g, "");
      if (key === "title_tag") meta.titleTag = val;
      else if (key === "meta_description") meta.metaDescription = val;
      else if (key === "slug") meta.slug = val;
      else if (key === "alt" && val) meta.altText.push(val);
    }
    body = text.slice((m.index ?? 0) + m[0].length).trim();
  } else {
    const h1 = text.indexOf("\n# ");
    if (!text.startsWith("# ") && h1 > 0) body = text.slice(h1 + 1).trim(); // drop chatter before the article
  }
  body = body.replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, "$1").trim();
  return { meta, body };
}

/** Inverse of parseDraft, so a stored version can be re-fed to the reviser exactly as the writer produced it. */
export function formatDraft(meta: ArticleMeta, body: string): string {
  const lines = ["---", `title_tag: ${meta.titleTag}`, `meta_description: ${meta.metaDescription}`, `slug: ${meta.slug}`, ...meta.altText.map((a) => `alt: ${a}`), "---", "", body];
  return lines.join("\n");
}

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => `<a href="${href}">${label}</a>`)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** Markdown (headings, lists, pipe tables, bold/italic/code/links, quotes, rules) to HTML. Covers everything the writer is told to use. */
export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let list: "ul" | "ol" | null = null;
  let table: string[][] | null = null;
  let quote: string[] = [];
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) html += `<p>${inline(para.join(" "))}</p>`;
    para = [];
  };
  const closeList = () => {
    if (list) html += `</${list}>`;
    list = null;
  };
  const closeTable = () => {
    if (!table) return;
    const [head, ...rows] = table;
    html += `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    table = null;
  };
  const closeQuote = () => {
    // Blank `>` lines split a quote into paragraphs (the author block's name line and its quote).
    if (quote.length) html += `<blockquote>${quote.join("\n").split(/\n\s*\n/).filter((p) => p.trim()).map((p) => `<p>${inline(p.split("\n").join(" "))}</p>`).join("")}</blockquote>`;
    quote = [];
  };
  const closeAll = () => {
    flushPara();
    closeList();
    closeTable();
    closeQuote();
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith("|") && line.endsWith("|")) {
      flushPara();
      closeList();
      closeQuote();
      if (/^\|[\s:|-]+\|$/.test(line)) continue;
      (table ??= []).push(line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      continue;
    }
    closeTable();
    if (!line) {
      closeAll();
      continue;
    }
    if (/^---+$/.test(line)) {
      closeAll();
      html += "<hr>";
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeAll();
      html += `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
      continue;
    }
    const q = line.match(/^>\s?(.*)$/);
    if (q) {
      flushPara();
      closeList();
      quote.push(q[1]);
      continue;
    }
    closeQuote();
    const bullet = line.match(/^[-*]\s+(.*)$/);
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushPara();
      const tag = bullet ? "ul" : "ol";
      if (list !== tag) {
        closeList();
        html += `<${tag}>`;
        list = tag;
      }
      html += `<li>${inline((bullet ?? numbered)![1])}</li>`;
      continue;
    }
    closeList();
    para.push(line);
  }
  closeAll();
  return html;
}

/** Plain text of the markdown (no syntax), for word counts and sentence maths. */
export function markdownToText(markdown: string): string {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/^\|?[\s:|-]+\|?$/gm, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*`|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const countWords = (text: string): number => (text.trim() ? text.trim().split(/\s+/).length : 0);

export type Heading = { level: number; text: string };
export function extractHeadings(markdown: string): Heading[] {
  return markdown
    .split("\n")
    .map((l) => l.match(/^(#{1,6})\s+(.*?)\s*$/))
    .filter((m): m is RegExpMatchArray => Boolean(m))
    .map((m) => ({ level: m[1].length, text: m[2].replace(/\*\*|`/g, "") }));
}

export type MdLink = { text: string; href: string };
export function extractLinks(markdown: string): MdLink[] {
  return [...markdown.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)].map((m) => ({ text: m[1], href: m[2] }));
}

/** FAQ pairs: under an H2 whose text mentions "FAQ" or "questions", each H3 is a question and the text after it is the answer. */
export function extractFaq(markdown: string): { question: string; answer: string }[] {
  const lines = markdown.split("\n");
  const out: { question: string; answer: string }[] = [];
  let inFaq = false;
  let current: { question: string; answer: string[] } | null = null;
  const push = () => {
    if (current && current.answer.join(" ").trim()) out.push({ question: current.question, answer: markdownToText(current.answer.join("\n")) });
    current = null;
  };
  for (const raw of lines) {
    const h = raw.match(/^(#{2,3})\s+(.*?)\s*$/);
    if (h && h[1] === "##") {
      push();
      inFaq = /\bfaq\b|frequently asked|common questions|questions/i.test(h[2]);
      continue;
    }
    if (!inFaq) continue;
    if (h && h[1] === "###") {
      push();
      current = { question: h[2].replace(/\*\*/g, ""), answer: [] };
      continue;
    }
    if (current) current.answer.push(raw);
  }
  push();
  return out;
}

/** Article + FAQPage JSON-LD for the draft. Dates are today's; the byline (if the writer put one in) becomes the author. */
export function buildJsonLd(opts: { headline: string; description: string; author: string; siteUrl: string; slug: string; body: string; today: string }): object[] {
  const nodes: object[] = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: opts.headline,
      description: opts.description,
      datePublished: opts.today,
      dateModified: opts.today,
      ...(opts.author ? { author: { "@type": "Person", name: opts.author } } : {}),
      mainEntityOfPage: `${opts.siteUrl.replace(/\/$/, "")}/${opts.slug}`,
    },
  ];
  const faq = extractFaq(opts.body);
  if (faq.length) {
    nodes.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
    });
  }
  return nodes;
}

/** The byline the writer was told to include ("By Jane Doe, CFP"), or "". */
export function findByline(body: string): string {
  const m = body.match(/(?:^|\n)\s*(?:\*\*|_|\*)?By\s+\[?([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/);
  return m ? m[1] : "";
}

/** The italic quote inside an article's author block (`> *"quote - Name"*`), or "". */
export function extractAuthorQuote(body: string): string {
  const m = body.match(/^>\s*\*["“](.+)\*\s*$/m);
  return m ? m[1].trim() : "";
}
