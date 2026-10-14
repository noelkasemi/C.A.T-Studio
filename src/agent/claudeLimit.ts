// Recognizes when a `claude` CLI failure is really "your Claude credits ran out" (or Claude is overloaded), so the app can say that plainly
// instead of showing what looks like an app error. The CLI's wording is not documented, so this is a pattern match: anything it does not
// recognize is left alone and shows its raw message.

export type ClaudeLimitKind = "usage_limit" | "overloaded";

export function limitMessage(kind: ClaudeLimitKind, resetAt?: number, now: number = Date.now()): string {
  if (kind === "overloaded") return "Claude is busy right now · try again in a minute";
  if (!resetAt) return "Claude usage reached · resets soon";
  const d = new Date(resetAt);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  const sameDay = d.toDateString() === new Date(now).toDateString();
  return `Claude usage reached · resets ${sameDay ? "at " : `${d.toLocaleDateString("en-GB", { weekday: "short" })} `}${time}`;
}

export class ClaudeLimitError extends Error {
  readonly kind: ClaudeLimitKind;
  readonly resetAt?: number;
  constructor(kind: ClaudeLimitKind, resetAt?: number, now?: number) {
    super(limitMessage(kind, resetAt, now));
    this.name = "ClaudeLimitError"; // the job tracker matches on this name, so it needs no import of this module
    this.kind = kind;
    this.resetAt = resetAt;
  }
}

/** Our own message text back to its kind, for errors that reached a route's catch block as plain text. */
export function limitKindOfMessage(message: string): ClaudeLimitKind | null {
  if (message.startsWith("Claude usage reached")) return "usage_limit";
  if (message.startsWith("Claude is busy right now")) return "overloaded";
  return null;
}

// Anchored to how the CLI words these, so ordinary text (a search volume of 529, "limit reached" in a page) is never read as a limit.
const USAGE = /usage limit|hit your limit|credit balance (?:is )?too low|out of (?:extra )?usage/i;
const OVERLOAD = /overloaded_error|api error:?\s*529/i;

/** The closing "result" event of a stream-json run: where the CLI reports its own failure, as opposed to tool output earlier in the stream. */
export function finalResultText(streamJson: string): string {
  const lines = streamJson.trim().split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const event = JSON.parse(lines[i]);
      if (event?.type === "result") return typeof event.result === "string" ? event.result : "";
    } catch {
      /* not a JSON line */
    }
  }
  return "";
}

/** The reset time named in the CLI's text: an epoch after a pipe ("...limit reached|1760448660"), or a clock time ("resets 3pm") read as its next occurrence. */
function resetTime(text: string, now: number): number | undefined {
  const epoch = /\|\s*(\d{10})\b/.exec(text);
  if (epoch) return Number(epoch[1]) * 1000;
  const clock = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (!clock) return undefined;
  let hour = Number(clock[1]);
  const minute = Number(clock[2] ?? 0);
  const meridiem = clock[3]?.toLowerCase();
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return undefined;
  const t = new Date(now);
  t.setHours(hour, minute, 0, 0);
  if (t.getTime() <= now) t.setDate(t.getDate() + 1);
  return t.getTime();
}

export function classifyClaudeFailure(text: string, now: number = Date.now()): { kind: ClaudeLimitKind; resetAt?: number } | null {
  if (!text) return null;
  if (USAGE.test(text)) return { kind: "usage_limit", resetAt: resetTime(text, now) };
  if (OVERLOAD.test(text)) return { kind: "overloaded" };
  return null;
}
