// Recorder: microphone → AudioWorklet → 16 kHz mono 16-bit PCM WAV → POST /api/voicemails.
// Built by hand instead of MediaRecorder so the upload is always WAV (not WebM/Opus).

const TARGET_RATE = 16000;
const MAX_SECONDS = 15 * 60;
const $ = (id) => document.getElementById(id);

let session = null; // { stream, ctx, chunks, startedAt, tick, wakeLock }
let recording = null; // { blob, url, seconds } — kept until the upload succeeds

// ── Recording ──────────────────────────────────────────────────────────────

async function startRecording() {
  $("mic-error").hidden = true;
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    return showMicError("This browser can't record audio. Use Chrome on Android.");
  }
  $("record").disabled = true; // no double-starts while the microphone spins up
  let stream;
  let ctx;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        // Phone call-style processing distorts audio played from a speaker.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    // Ask the browser to resample to 16 kHz itself; fall back to the device rate.
    let source;
    try {
      ctx = new AudioContext({ sampleRate: TARGET_RATE });
      source = ctx.createMediaStreamSource(stream);
    } catch {
      await ctx?.close();
      ctx = new AudioContext();
      source = ctx.createMediaStreamSource(stream);
    }
    await ctx.audioWorklet.addModule("/wav-recorder-worklet.js");
    const node = new AudioWorkletNode(ctx, "wav-recorder");
    const chunks = [];
    node.port.onmessage = ({ data }) => {
      chunks.push(data);
      showLevel(data);
    };
    source.connect(node);
    if (ctx.state === "suspended") await ctx.resume();

    session = { stream, ctx, chunks, startedAt: Date.now() };
    session.tick = setInterval(updateTimer, 250);
    setMode("recording");
    // Best effort, and not worth delaying the Stop button for.
    keepScreenOn().then((lock) => (session ? (session.wakeLock = lock) : lock?.release()));
  } catch (err) {
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
    showMicError(
      err?.name === "NotAllowedError"
        ? "Microphone access was blocked. Allow it in the browser's site settings, then try again."
        : `Couldn't start recording (${err?.message || err?.name || err}). Please try again.`,
    );
  } finally {
    $("record").disabled = false;
  }
}

async function stopRecording() {
  if (!session) return;
  const { stream, ctx, chunks, tick, wakeLock } = session;
  session = null;
  clearInterval(tick);
  stream.getTracks().forEach((t) => t.stop());
  wakeLock?.release().catch(() => {});
  const rate = ctx.sampleRate;
  await ctx.close();

  const samples = resample(concat(chunks), rate, TARGET_RATE);
  const blob = encodeWav(samples, TARGET_RATE);
  recording = { blob, url: URL.createObjectURL(blob), seconds: samples.length / TARGET_RATE };
  $("preview").src = recording.url;
  setMode("review");
}

function discard() {
  if (recording) URL.revokeObjectURL(recording.url);
  recording = null;
  $("preview").removeAttribute("src");
  $("upload-status").textContent = "";
  setMode("idle");
}

// ── Upload ─────────────────────────────────────────────────────────────────

function upload() {
  if (!recording) return;
  const status = $("upload-status");
  status.className = "upload-status";
  status.removeAttribute("data-id");
  setMode("uploading");

  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/voicemails");
  xhr.setRequestHeader("content-type", "audio/wav");
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) status.textContent = `Uploading… ${Math.round((e.loaded / e.total) * 100)}%`;
  };
  xhr.onload = () => {
    if (xhr.status === 401) return (location.href = "/login?next=/");
    if (xhr.status === 201) {
      const { id } = JSON.parse(xhr.responseText);
      status.dataset.id = id;
      status.textContent = "Uploaded ✓ It will appear in the list with a summary in about a minute.";
      status.classList.add("ok");
      URL.revokeObjectURL(recording.url);
      recording = null;
      return setMode("uploaded");
    }
    let message = `HTTP ${xhr.status}`;
    try { message = JSON.parse(xhr.responseText).error ?? message; } catch {}
    uploadFailed(message);
  };
  xhr.onerror = () => uploadFailed("network error, check your connection");
  status.textContent = "Uploading…";
  xhr.send(recording.blob);
}

function uploadFailed(reason) {
  const status = $("upload-status");
  status.textContent = `Upload failed (${reason}). Your recording is still here.`;
  status.classList.add("error");
  $("upload").textContent = "Try again";
  setMode("review");
}

// ── Audio helpers ──────────────────────────────────────────────────────────

function concat(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

/** Downsample by averaging each output sample's input window (a simple low-pass). */
function resample(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

/** 16-bit PCM mono WAV. */
function encodeWav(samples, rate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const ascii = (offset, s) => [...s].forEach((ch, i) => v.setUint8(offset + i, ch.charCodeAt(0)));
  ascii(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); ascii(8, "WAVE");
  ascii(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ascii(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

// ── UI ─────────────────────────────────────────────────────────────────────

function setMode(mode) {
  $("record").hidden = mode === "recording";
  $("record").disabled = mode === "uploading";
  $("stop").hidden = mode !== "recording";
  $("record-panel").hidden = mode === "review" || mode === "uploading" || mode === "uploaded";
  $("review-panel").hidden = mode !== "review" && mode !== "uploading";
  $("upload").disabled = $("discard").disabled = mode === "uploading";
  $("after-upload").hidden = mode !== "uploaded";
  if (mode === "idle") {
    $("timer").textContent = "0:00";
    $("level").style.width = "0";
    $("upload").textContent = "Upload";
  }
  document.body.dataset.mode = mode;
}

function updateTimer() {
  if (!session) return;
  const s = Math.floor((Date.now() - session.startedAt) / 1000);
  $("timer").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  if (s >= MAX_SECONDS) stopRecording();
}

function showLevel(block) {
  let peak = 0;
  for (const x of block) peak = Math.max(peak, Math.abs(x));
  $("level").style.width = `${Math.min(100, peak * 140)}%`;
  $("level").classList.toggle("hot", peak > 0.95);
}

function showMicError(message) {
  $("mic-error").textContent = message;
  $("mic-error").hidden = false;
}

async function keepScreenOn() {
  try { return await navigator.wakeLock?.request("screen"); } catch { return undefined; }
}
document.addEventListener("visibilitychange", async () => {
  if (session && document.visibilityState === "visible") session.wakeLock = await keepScreenOn();
});

window.addEventListener("beforeunload", (e) => {
  if (session || recording) e.preventDefault(); // unsent recording: ask before leaving
});

$("record").addEventListener("click", startRecording);
$("stop").addEventListener("click", stopRecording);
$("discard").addEventListener("click", discard);
$("upload").addEventListener("click", upload);
$("again").addEventListener("click", discard);
setMode("idle");
