export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  durationSeconds: number;
}

const ascii = (view: DataView, offset: number) =>
  String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));

/** Parse a RIFF/WAVE PCM header. Returns null if the bytes aren't a usable WAV. */
export function parseWav(bytes: ArrayBuffer): WavInfo | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes);
  if (ascii(view, 0) !== "RIFF" || ascii(view, 8) !== "WAVE") return null;

  let fmt: { channels: number; sampleRate: number; byteRate: number; bitsPerSample: number } | undefined;
  let dataBytes: number | undefined;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = ascii(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && size >= 16 && body + 16 <= bytes.byteLength) {
      if (view.getUint16(body, true) !== 1) return null; // PCM only
      fmt = {
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        byteRate: view.getUint32(body + 8, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      dataBytes = Math.min(size, bytes.byteLength - body); // tolerate streaming headers
      break;
    }
    offset = body + size + (size % 2); // chunks are word-aligned
  }
  if (!fmt || dataBytes === undefined || fmt.byteRate === 0) return null;
  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    durationSeconds: dataBytes / fmt.byteRate,
  };
}
