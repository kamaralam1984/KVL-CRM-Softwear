// Durable outbox for events the QR service sends to the CRM — no message is lost while the CRM is down.
//
// An event the CRM can't take right now (unreachable, restarting, 5xx, rate-limited, 401/404 during a deploy) is
// written to `dir` as one JSON file and re-sent oldest-first by flush() until the CRM accepts it; only then is the
// file removed (the CRM dedupes messages by id, so a repeat is harmless). An event the CRM rejects as invalid
// (any other 4xx) is moved to `dir/rejected/` — kept, never deleted. Files are written atomically (tmp + rename),
// so a crash mid-write never replays half a message.
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, renameSync } from "node:fs";

export const isRetryable = (status) => status === 0 || status === 401 || status === 404 || status === 408 || status === 429 || status >= 500;
const isOk = (status) => status >= 200 && status < 300;

/**
 * @param {{ dir: string, post: (payload: Record<string, unknown>) => Promise<number>, log?: { info: Function, warn: Function, error: Function }, gapMs?: number }} o
 *   post = sends one payload, resolves to the HTTP status (0 = network error / timeout). Never rejects.
 */
export function createOutbox({ dir, post, log = console, gapMs = 650 }) {
  const rejectedDir = `${dir}/rejected`;
  try { mkdirSync(rejectedDir, { recursive: true }); } catch (err) { log.error(`outbox: cannot create ${dir}: ${err}`); }
  let seq = 0, flushing = false;
  const stamp = () => `${String(Date.now()).padStart(14, "0")}-${process.pid}-${String(seq++).padStart(6, "0")}`;

  function save(payload, why) {
    try {
      const name = `${stamp()}.json`;
      writeFileSync(`${dir}/${name}.tmp`, JSON.stringify(payload));
      renameSync(`${dir}/${name}.tmp`, `${dir}/${name}`);
      log.warn({ why, file: name }, "CRM unavailable — saved to the outbox, will retry");
      return true;
    } catch (err) { log.error({ err: String(err) }, "OUTBOX WRITE FAILED — this event could not be saved"); return false; }
  }
  function reject(payload, status) {
    try { writeFileSync(`${rejectedDir}/${stamp()}-http${status}.json`, JSON.stringify(payload)); } catch {}
    log.error({ status }, "CRM rejected an event as invalid — kept in the outbox's rejected/ folder");
  }

  /** Send now; anything that doesn't get through is saved for retry. Resolves to "sent" | "saved" | "rejected". */
  async function deliver(payload) {
    const status = await post(payload);
    if (isOk(status)) return "sent";
    if (isRetryable(status)) { save(payload, `HTTP ${status || "network error"}`); return "saved"; }
    reject(payload, status);
    return "rejected";
  }

  /** Re-sends saved events oldest-first; stops at the first one the CRM still can't take. Resolves to the number sent. */
  async function flush() {
    if (flushing) return 0;
    flushing = true;
    let sent = 0;
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
      for (const [i, f] of files.entries()) {
        const path = `${dir}/${f}`;
        let payload;
        try { payload = JSON.parse(readFileSync(path, "utf8")); } catch { renameSync(path, `${rejectedDir}/${f}.unreadable`); continue; }
        const status = await post(payload);
        if (isOk(status)) { rmSync(path, { force: true }); sent++; }
        else if (isRetryable(status)) break; // still down — keep the order, try again later
        else renameSync(path, `${rejectedDir}/${f.replace(/\.json$/, "")}-http${status}.json`);
        if (gapMs && i < files.length - 1) await new Promise((r) => setTimeout(r, gapMs)); // stay under the CRM rate limit
      }
      if (sent) log.info({ sent, left: files.length - sent }, "outbox: delivered saved events to the CRM");
    } catch (err) { log.warn({ err: String(err) }, "outbox flush failed"); } finally { flushing = false; }
    return sent;
  }

  const pending = () => { try { return readdirSync(dir).filter((f) => f.endsWith(".json")).length; } catch { return -1; } };
  return { deliver, flush, pending };
}
