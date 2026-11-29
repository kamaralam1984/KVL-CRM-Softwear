// HTTP byte-range parsing for streamed downloads (single range only).

/** "bytes=0-1023" / "bytes=500-" / "bytes=-500" → [start, end] (inclusive); null = no/unsupported header (send all). */
export function parseRange(h: string | null, size: number): [number, number] | null | "invalid" {
  const m = /^bytes=(\d*)-(\d*)$/.exec((h ?? "").trim());
  if (!m || (!m[1] && !m[2]) || size === 0) return null;
  let start: number, end: number;
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  return start > end || start >= size ? "invalid" : [start, end];
}
