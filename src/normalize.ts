// Validate and normalize what the LLM returned. The model is told never to guess,
// but we don't rely on that: anything that isn't supported by the transcript, or
// isn't in the required format, becomes null.

export interface Summary {
  caller_name: string | null;
  callback_number: string | null;
  date: string | null;
  time: string | null;
  summary: string;
  urgent: boolean;
}

const DIGIT_WORDS: Record<string, string> = {
  zero: "0", oh: "0", one: "1", two: "2", three: "3", four: "4",
  five: "5", six: "6", seven: "7", eight: "8", nine: "9",
};

/** All digits in the text, in order, with spoken digit words converted ("five five five" → "555"). */
export function digitStream(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g, (w) => DIGIT_WORDS[w])
    .replace(/\D/g, "");
}

/**
 * Format a callback number as 555-123-4567 / 123-4567, plus " x204" for an extension.
 * Returns null unless it's a complete number whose digits all appear in the transcript.
 */
export function normalizePhone(raw: unknown, transcript: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const m = /^(.*?)(?:\s*(?:,|;)?\s*(?:x|ext\.?|extension)\s*(\d{1,6}))?\s*$/i.exec(raw.trim());
  if (!m) return null;
  let digits = m[1].replace(/\D/g, "");
  const extension = m[2];
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10 && digits.length !== 7) return null; // incomplete: never complete it

  const heard = digitStream(transcript);
  if (!heard.includes(digits)) return null; // not what the caller said
  if (extension && !heard.includes(extension)) return null;

  const formatted =
    digits.length === 10
      ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`
      : `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return extension ? `${formatted} x${extension}` : formatted;
}

const NAME_FILLER = new Set(["from", "of", "with", "at", "the", "and", "inc", "llc", "co", "ltd", "corp", "company"]);
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9'\s-]/g, " ").split(/[\s-]+/).filter(Boolean);

/** Keep the caller name only if every meaningful word in it was actually said. */
export function normalizeName(raw: unknown, transcript: string): string | null {
  if (typeof raw !== "string") return null;
  // The model sometimes fills an unstated company with the word null ("Kenika, null").
  const name = raw.trim().replace(/\s+/g, " ").replace(/,\s*(null|none|unknown|n\/a)$/i, "");
  if (!name || /^(unknown|none|null|n\/a|caller)$/i.test(name)) return null;
  const heard = new Set(words(transcript).map((w) => w.replace(/'s$/, "")));
  const meaningful = words(name).map((w) => w.replace(/'s$/, "")).filter((w) => !NAME_FILLER.has(w));
  if (meaningful.length === 0 || !meaningful.every((w) => heard.has(w))) return null;
  return name;
}

export function normalizeDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(raw) ? raw : null;
}

export function normalizeTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
}

export function normalizeSummary(raw: Record<string, unknown>, transcript: string): Summary {
  const summary = typeof raw.summary === "string" && raw.summary.trim() ? raw.summary.trim() : "(no summary)";
  return {
    caller_name: normalizeName(raw.caller_name, transcript),
    callback_number: normalizePhone(raw.callback_number, transcript),
    date: normalizeDate(raw.date),
    time: normalizeTime(raw.time),
    summary,
    urgent: raw.urgent === true || raw.urgent === "true",
  };
}
