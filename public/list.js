// List page: render GET /api/voicemails (already ordered urgent-first, then newest call),
// poll while anything is still in progress. All text goes in via textContent.

const list = document.getElementById("voicemails");
const template = document.getElementById("voicemail-template");
const IN_PROGRESS = new Set(["uploaded", "transcribing", "summarizing"]);
const POLL_MS = 10_000;
let pollTimer;

const api = async (path, options) => {
  const res = await fetch(path, options);
  if (res.status === 401) location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
  return res;
};

const fmtWhen = (iso) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function fmtMentioned(date, time) {
  const parts = [];
  if (date) {
    const [y, m, d] = date.split("-").map(Number);
    parts.push(new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }));
  }
  if (time) {
    const [h, min] = time.split(":").map(Number);
    parts.push(new Date(2000, 0, 1, h, min).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  }
  return parts.length ? `Mentions: ${parts.join(", ")}` : "";
}

/** "555-123-4567 x204" → "tel:+15551234567,204" (the comma makes phones dial the extension). */
function telHref(number) {
  const [main, ext] = number.split(/\s*x/);
  const digits = main.replace(/\D/g, "");
  const full = digits.length === 10 ? `+1${digits}` : digits;
  return `tel:${full}${ext ? `,${ext}` : ""}`;
}

function setText(el, text) {
  el.textContent = text ?? "";
  el.hidden = !text;
}

function render(v, existing) {
  const li = existing ?? template.content.firstElementChild.cloneNode(true);
  li.dataset.id = v.id;
  li.dataset.status = v.status;
  li.classList.toggle("is-urgent", v.urgent);
  li.querySelector(".urgent-badge").hidden = !v.urgent;

  const done = v.status === "done";
  setText(li.querySelector(".caller"), done ? v.caller_name || "Unknown caller" : "");
  const callback = li.querySelector(".callback");
  setText(callback, v.callback_number);
  if (v.callback_number) callback.href = telHref(v.callback_number);
  else callback.removeAttribute("href");

  const summary =
    v.status === "done" ? v.summary : v.status === "failed" ? "" : `Processing (${v.status})…`;
  setText(li.querySelector(".summary"), summary);
  setText(li.querySelector(".error"), v.status === "failed" ? v.error || "Processing failed" : "");

  const status = li.querySelector(".status");
  status.textContent = v.status;
  status.className = `status status-${v.status}`;
  // Called: from the phone system's announcement; Recorded: when the office uploaded it.
  const called = li.querySelector(".called");
  setText(called, !done ? "" : v.called_at ? `Called ${fmtWhen(v.called_at)}` : "Call time unknown");
  called.classList.toggle("unknown", done && !v.called_at);
  li.querySelector(".received").textContent = `Recorded ${fmtWhen(v.created_at)}`;
  setText(li.querySelector(".mentioned"), fmtMentioned(v.date, v.time));
  li.querySelector(".retry").hidden = v.status !== "failed";
  return li;
}

async function toggleDetails(li, { play = false } = {}) {
  const details = li.querySelector(".details");
  const audio = li.querySelector("audio");
  const opening = details.hidden || play;
  details.hidden = !opening;
  if (!opening) return audio.pause();

  if (!audio.getAttribute("src")) audio.src = `/api/voicemails/${li.dataset.id}/audio`;
  const transcript = li.querySelector(".transcript");
  if (!transcript.dataset.loaded) {
    const res = await api(`/api/voicemails/${li.dataset.id}/transcript`);
    transcript.textContent = res.ok ? (await res.text()) || "(no speech detected)" : "Transcript not available yet.";
    if (res.ok) transcript.dataset.loaded = "1";
  }
  if (play) {
    document.querySelectorAll(".voicemail audio").forEach((a) => a !== audio && a.pause());
    await audio.play().catch(() => {});
  }
}

list.addEventListener("click", async (event) => {
  const li = event.target.closest(".voicemail");
  if (!li) return;
  const id = li.dataset.id;

  if (event.target.closest(".play")) {
    const audio = li.querySelector("audio");
    if (audio.getAttribute("src") && !audio.paused) return audio.pause();
    return toggleDetails(li, { play: true });
  }
  if (event.target.closest(".retry")) {
    event.target.disabled = true;
    await api(`/api/voicemails/${id}/retry`, { method: "POST" });
    return refresh();
  }
  if (event.target.closest(".delete")) {
    if (!confirm("Delete this voicemail and its recording? This can't be undone.")) return;
    const res = await api(`/api/voicemails/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) li.remove();
    return;
  }
  // Tapping anywhere else on the summary row toggles the details.
  if (event.target.closest(".summary-row") && !event.target.closest("a")) toggleDetails(li);
});

async function refresh() {
  clearTimeout(pollTimer);
  const errorEl = document.getElementById("load-error");
  try {
    const res = await api("/api/voicemails");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { voicemails } = await res.json();
    errorEl.hidden = true;

    const existing = new Map([...list.children].map((li) => [li.dataset.id, li]));
    voicemails.forEach((v, i) => {
      const li = render(v, existing.get(v.id));
      existing.delete(v.id);
      if (list.children[i] !== li) list.insertBefore(li, list.children[i] ?? null);
    });
    existing.forEach((li) => li.remove());
    document.getElementById("empty").hidden = voicemails.length > 0;

    if (voicemails.some((v) => IN_PROGRESS.has(v.status))) pollTimer = setTimeout(refresh, POLL_MS);
  } catch (err) {
    setText(errorEl, `Couldn't load voicemails (${err.message}). Retrying…`);
    pollTimer = setTimeout(refresh, POLL_MS);
  }
}

// Keep each row's ▶/⏸ button in sync with its player (also when using the native controls).
for (const type of ["play", "pause", "ended"]) {
  list.addEventListener(type, (event) => {
    const button = event.target.closest(".voicemail")?.querySelector(".play");
    if (!button) return;
    const playing = type === "play";
    button.textContent = playing ? "⏸" : "▶";
    button.setAttribute("aria-label", playing ? "Pause" : "Play and show details");
  }, true); // media events don't bubble; listen in the capture phase
}

document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh());
refresh();
