// Date context for the summarizer. The model is bad at calendar arithmetic, so
// we hand it a ready-made calendar relative to the upload time in the office's
// timezone and ask it to pick from that.

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface LocalMoment {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  weekday: string; // e.g. "Wednesday"
}

/** The wall-clock date/time of an instant in a timezone. */
export function localMoment(iso: string, timeZone: string): LocalMoment {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`, weekday: weekdayOf(date) };
}

export function weekdayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Text block describing "now" and the next 7 days, for the prompt. */
export function calendarContext(iso: string, timeZone: string): string {
  const now = localMoment(iso, timeZone);
  const lines = [
    `Voicemail received: ${now.weekday} ${now.date} at ${now.time} (${timeZone}).`,
    `Calendar (a weekday name means the next one after today):`,
    `- today: ${now.weekday} ${now.date}`,
  ];
  for (let i = 1; i <= 7; i++) {
    const date = addDays(now.date, i);
    lines.push(`- ${i === 1 ? "tomorrow: " : ""}${weekdayOf(date)} ${date}`);
  }
  return lines.join("\n");
}
