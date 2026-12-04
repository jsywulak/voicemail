// Wall-clock date/time helpers for the office timezone. The model never does
// calendar arithmetic: it reports "today"/"yesterday" and the code works out the date.

export interface LocalMoment {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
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
  return { date, time: `${parts.hour}:${parts.minute}` };
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The UTC instant (ISO) of a wall-clock date and time in a timezone. */
export function localToUtc(date: string, time: string, timeZone: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const target = Date.UTC(y, m - 1, d, h, min);
  let guess = target;
  // Correct by the zone's offset; the second pass settles DST boundaries.
  for (let i = 0; i < 2; i++) {
    const local = localMoment(new Date(guess).toISOString(), timeZone);
    const [ly, lm, ld] = local.date.split("-").map(Number);
    const [lh, lmin] = local.time.split(":").map(Number);
    guess += target - Date.UTC(ly, lm - 1, ld, lh, lmin);
  }
  return new Date(guess).toISOString();
}
