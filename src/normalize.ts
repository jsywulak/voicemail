// Validate and normalize what the LLM returned. The model is told never to guess,
// but we don't rely on that: anything that isn't supported by the transcript, or
// isn't in the required format, becomes null.

import { addDays, localMoment, localToUtc } from "./dates";

export interface Summary {
  called_at: string | null; // ISO UTC; when the caller phoned (from the phone system's announcement)
  caller_name: string | null;
  callback_number: string | null;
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

export function normalizeTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
}

/**
 * True if the transcript spells the caller's name in more than one way
 * ("Kenika" … "Camiga"). Only spellings actually in the transcript count, and a
 * shorter form of the same name ("Kenika" vs "Kenika Jones") isn't a difference.
 */
export function nameIsUncertain(spellings: unknown, transcript: string): boolean {
  if (!Array.isArray(spellings)) return false;
  const heard = spellings
    .map((s) => normalizeName(s, transcript))
    .filter((s): s is string => s !== null)
    .map((s) => new Set(words(s).filter((w) => !NAME_FILLER.has(w))));
  const within = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));
  return heard.some((a, i) => heard.slice(i + 1).some((b) => !within(a, b) && !within(b, a)));
}

/**
 * When the call came in, from the phone system's "Received today/yesterday at 9:08 AM"
 * announcement, as a UTC instant. The model reads it, but the code only accepts it where
 * the phone system says it: at the very start of the transcript ("Today at 8, 18 a.m.",
 * "at 8 0 4 a.m.") or straight after the word "received" ("Message received today at
 * 8.30 a.m.", also at the end). A time the caller says mid-message never matches.
 * Whisper sometimes drops the day word; then it's today. Null if the result is later
 * than the recording.
 */
export function normalizeCalledAt(
  day: unknown, rawTime: unknown, transcript: string, recordedAt: string, timeZone: string,
): string | null {
  // No day from the model (Whisper sometimes drops it: "at 8 0 4 a.m.") means today,
  // matching the transcript check below.
  if (day === null || day === undefined) day = "today";
  if (day !== "today" && day !== "yesterday") return null;
  const time = normalizeTime(rawTime);
  if (!time) return null;
  const [h, min] = time.split(":").map(Number);
  // Spoken as 12-hour time: 22:59 → "1059", 09:08 → "908" (also "9 0 8"), 15:00 → "3".
  const spoken = `${h % 12 || 12}${min === 0 ? "" : String(min).padStart(2, "0")}`;

  const tokens = transcript.trim().split(/\s+/);
  const word = (i: number) => (tokens[i] ?? "").toLowerCase().replace(/[^a-z]/g, "");
  /** Does "[today|yesterday] [at] <time>" starting at token i say the model's day and time? */
  const announcesAt = (i: number) => {
    let saidDay = "today";
    if (word(i) === "today" || word(i) === "yesterday") saidDay = word(i++);
    if (word(i) === "at") i++;
    if (!/^\d/.test(tokens[i] ?? "")) return false;
    return saidDay === day && digitStream(tokens.slice(i, i + 4).join(" ")).startsWith(spoken);
  };
  const starts = [0, ...tokens.flatMap((_, i) => (word(i) === "received" ? [i + 1] : []))];
  if (!starts.some(announcesAt)) return null;

  const recordedDay = localMoment(recordedAt, timeZone).date;
  const calledAt = localToUtc(day === "today" ? recordedDay : addDays(recordedDay, -1), time, timeZone);
  return Date.parse(calledAt) <= Date.parse(recordedAt) + 60_000 ? calledAt : null;
}

/** "Kenika" → "Kenika (?)" when the transcript spells the name more than one way. */
const withDoubt = (name: string | null, uncertain: boolean) => (name && uncertain ? `${name} (?)` : name);

export function normalizeSummary(
  raw: Record<string, unknown>, transcript: string, recordedAt: string, timeZone: string,
): Summary {
  const summary = typeof raw.summary === "string" && raw.summary.trim() ? raw.summary.trim() : "(no summary)";
  return {
    called_at: normalizeCalledAt(raw.call_day, raw.call_time, transcript, recordedAt, timeZone),
    caller_name: withDoubt(normalizeName(raw.caller_name, transcript), nameIsUncertain(raw.name_spellings, transcript)),
    callback_number: normalizePhone(raw.callback_number, transcript),
    summary,
    urgent: raw.urgent === true || raw.urgent === "true",
  };
}
