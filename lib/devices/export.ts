// CSV export of a company phone's collected data (calls, messages/notifications, locations). Used by
// GET /api/devices/export. Spreadsheet-formula-leading values are escaped (CLAUDE.md §10) so an exported
// cell like "=cmd" can't run as a formula in Excel/Sheets.
export type ExportKind = "calls" | "messages" | "whatsapp" | "locations" | "all";

export interface ExportRow { kind: string; at: string; data: Record<string, unknown> }

const FORMULA_LEAD = /^[=+\-@\t\r]/;
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (FORMULA_LEAD.test(s)) s = "'" + s; // neutralise CSV/formula injection
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

const istTime = (iso: string) => {
  try { return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }); }
  catch { return iso; }
};

/** Which event kinds a requested export covers. "whatsapp" is notifications narrowed to WhatsApp (filtered by caller). */
export function kindsFor(kind: ExportKind): string[] {
  switch (kind) {
    case "calls": return ["call"];
    case "messages": case "whatsapp": return ["notification"];
    case "locations": return ["location"];
    case "all": return ["call", "notification", "location", "health", "alert"];
  }
}

/** Build the CSV text for an export kind from already-fetched rows (newest first → printed oldest first). */
export function buildCsv(kind: ExportKind, rows: ExportRow[]): string {
  const ordered = [...rows].reverse();
  let header: string[];
  let line: (r: ExportRow) => unknown[];

  if (kind === "calls") {
    header = ["Date/Time (IST)", "Direction", "Number", "Name", "Duration (sec)"];
    line = (r) => [istTime(r.at), r.data.type, r.data.number, r.data.name, r.data.durationSec];
  } else if (kind === "messages" || kind === "whatsapp") {
    header = ["Date/Time (IST)", "App", "Title", "Message", "Removed"];
    line = (r) => [istTime(r.at), r.data.appName || r.data.app, r.data.title, r.data.text, r.data.removed ? "yes" : ""];
  } else if (kind === "locations") {
    header = ["Date/Time (IST)", "Latitude", "Longitude", "Accuracy (m)", "Map link"];
    line = (r) => [istTime(r.at), r.data.lat, r.data.lng, r.data.accuracy, `https://maps.google.com/?q=${r.data.lat},${r.data.lng}`];
  } else {
    header = ["Date/Time (IST)", "Kind", "Details"];
    line = (r) => [istTime(r.at), r.kind, JSON.stringify(r.data)];
  }

  const out = [header.map(csvCell).join(",")];
  for (const r of ordered) out.push(line(r).map(csvCell).join(","));
  return "﻿" + out.join("\r\n"); // BOM so Excel reads UTF-8 (Hindi names etc.)
}
