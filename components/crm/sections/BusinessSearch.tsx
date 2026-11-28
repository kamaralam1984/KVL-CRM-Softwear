"use client";
// Business Search — find real local businesses by type + city, see what each one needs,
// and reach out in one tap (free: WhatsApp click-to-chat, your mail app, phone call) or
// save them to the CRM with full details and a ready call task.

import { useEffect, useState, type FormEvent } from "react";
import {
  MapPin, Search, Loader2, MessageCircle, Mail, Phone, Globe, Save, CheckSquare, Square, ExternalLink, Copy, Check, History,
} from "lucide-react";
import { Card, Badge, SectionHeader, EmptyState } from "@/components/ui";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/security/clientSession";
import { saveSearchedLeads, getLeadgenRuns, type LeadgenRun, type SearchResultInput } from "@/lib/actions/leadSearch";

type Capabilities = { search: string; ai: boolean; email: string; whatsapp: string; call: string };
type Category = { key: string; label: string };
type Result = SearchResultInput & {
  sourceId: string;
  inCrm: boolean;
  email_subject: string;
  email_body: string;
  whatsapp_text: string;
  links: SearchResultInput["links"] & { email: string | null };
};

const inputCls =
  "w-full px-3 py-2.5 rounded-xl bg-[#0a1628] border border-crm-border text-sm text-slate-200 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]/60 transition-colors";
const actionCls =
  "inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#D4AF37]";

function ModeChip({ label, free, value }: { label: string; free: boolean; value: string }) {
  return (
    <div className="rounded-xl border border-crm-border bg-white/[0.02] px-3 py-2">
      <p className="text-[10px] uppercase tracking-wider text-slate-500">{label}</p>
      <p className="text-xs text-slate-200 mt-0.5">{value}</p>
      <Badge tone={free ? "emerald" : "amber"} className="mt-1">{free ? "Free" : "Paid"}</Badge>
    </div>
  );
}

export default function BusinessSearch() {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState("hospital");
  const [city, setCity] = useState("Patna");
  const [onlyNoWebsite, setOnlyNoWebsite] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [copied, setCopied] = useState("");
  const [runs, setRuns] = useState<LeadgenRun[]>([]);

  useEffect(() => {
    fetch("/api/leadgen/search", { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.ok) { setCaps(d.capabilities); setCategories(d.categories); } })
      .catch(() => {});
    getLeadgenRuns(7).then(setRuns).catch(() => {});
  }, []);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    setSaveMsg("");
    setResults(null);
    setSelected(new Set());
    try {
      const res = await fetch("/api/leadgen/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ category, city, onlyNoWebsite, limit: 40 }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) throw new Error(d.error || `Search failed (${res.status})`);
      setResults(d.results);
      if (d.capabilities) setCaps(d.capabilities);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed — try again.");
    } finally {
      setLoading(false);
    }
  }

  const toggle = (id: string) =>
    setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const selectable = (results ?? []).filter((r) => !r.inCrm);
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.sourceId));

  async function saveSelected() {
    if (!results || saving) return;
    const picked = results.filter((r) => selected.has(r.sourceId));
    if (!picked.length) return;
    setSaving(true);
    setSaveMsg("");
    try {
      const r = await saveSearchedLeads(picked);
      if (r.error) throw new Error(r.error);
      setResults((prev) => (prev ?? []).map((x) => (selected.has(x.sourceId) ? { ...x, inCrm: true } : x)));
      setSelected(new Set());
      setSaveMsg(`${r.saved} saved to Leads with a call task each${r.skipped ? ` · ${r.skipped} already in CRM` : ""}.`);
    } catch (err) {
      setSaveMsg(err instanceof Error ? `Not saved: ${err.message}` : "Not saved — try again.");
    } finally {
      setSaving(false);
    }
  }

  function copy(text: string, key: string) {
    navigator.clipboard?.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied(""), 1500); }).catch(() => {});
  }

  const noWebsiteCount = (results ?? []).filter((r) => !r.website).length;

  return (
    <div className="p-4 sm:p-5 h-full overflow-y-auto space-y-4">
      <SectionHeader title="Business Search" subtitle="Find real local businesses, see what they need, and reach out in one tap" />

      {caps && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" aria-label="Active providers">
          <ModeChip label="Search" free={caps.search !== "google_maps"} value={caps.search === "google_maps" ? "Google Maps" : "OpenStreetMap"} />
          <ModeChip label="Messages" free={!caps.ai} value={caps.ai ? "AI-written" : "Smart templates"} />
          <ModeChip label="Email" free={caps.email !== "resend"} value={caps.email === "resend" ? "Auto-send" : "Opens your mail app"} />
          <ModeChip label="WhatsApp" free={caps.whatsapp !== "api"} value={caps.whatsapp === "api" ? "Auto-send (API)" : "Click-to-chat"} />
          <ModeChip label="Call" free={caps.call !== "api"} value={caps.call === "api" ? "Calling API" : "Your phone"} />
        </div>
      )}

      <Card>
        <form onSubmit={search} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div>
            <label htmlFor="bs-cat" className="text-[11px] text-slate-500 mb-1 block">Business type</label>
            <select id="bs-cat" value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}>
              {(categories.length ? categories : [{ key: "hospital", label: "Hospital" }]).map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="bs-city" className="text-[11px] text-slate-500 mb-1 block">City / area</label>
            <input id="bs-city" value={city} onChange={(e) => setCity(e.target.value)} className={inputCls} placeholder="Patna" autoComplete="address-level2" required />
          </div>
          <button type="submit" disabled={loading || !city.trim()}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl text-sm font-semibold text-black disabled:opacity-50"
            style={{ background: "linear-gradient(135deg,#D4AF37,#F5C842)" }}>
            {loading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
            {loading ? "Searching…" : "Search"}
          </button>
          <label className="sm:col-span-3 inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none">
            <input type="checkbox" checked={onlyNoWebsite} onChange={(e) => setOnlyNoWebsite(e.target.checked)} className="accent-[#D4AF37] w-4 h-4" />
            Only businesses without a website (best website-order prospects)
          </label>
        </form>
      </Card>

      {error && <p role="alert" className="text-xs text-rose-400 border border-rose-500/30 bg-rose-500/10 rounded-lg px-3 py-2">{error}</p>}

      {loading && (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-2xl bg-white/[0.03] border border-crm-border animate-pulse" />)}
        </div>
      )}

      {results && !loading && (
        results.length === 0 ? (
          <EmptyState icon={<MapPin size={18} />} title="No businesses found" hint="Try another business type or a bigger city name (e.g. “Patna”)." />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <p className="text-xs text-slate-400" role="status">
                {results.length} businesses · <span className="text-amber-400">{noWebsiteCount} without a website</span>
              </p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setSelected(allSelected ? new Set() : new Set(selectable.map((r) => r.sourceId)))}
                  className={cn(actionCls, "border-crm-border text-slate-300 hover:bg-white/[0.05]")}>
                  {allSelected ? <CheckSquare size={13} /> : <Square size={13} />} {allSelected ? "Clear" : "Select all new"}
                </button>
                <button type="button" onClick={saveSelected} disabled={!selected.size || saving}
                  className={cn(actionCls, "border-[#D4AF37]/40 text-[#D4AF37] hover:bg-[#D4AF37]/10 disabled:opacity-40")}>
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save {selected.size || ""} to CRM
                </button>
              </div>
            </div>
            {saveMsg && <p role="status" className="text-xs text-emerald-400">{saveMsg}</p>}

            <ul className="space-y-2">
              {results.map((r) => (
                <li key={r.sourceId} className={cn("rounded-2xl border p-3 sm:p-4", r.inCrm ? "border-crm-border bg-white/[0.01] opacity-70" : "border-crm-border bg-white/[0.02]")}>
                  <div className="flex items-start gap-3">
                    {!r.inCrm ? (
                      <button type="button" onClick={() => toggle(r.sourceId)} aria-pressed={selected.has(r.sourceId)} aria-label={`Select ${r.name}`}
                        className="mt-0.5 text-slate-400 hover:text-[#D4AF37] min-w-[24px]">
                        {selected.has(r.sourceId) ? <CheckSquare size={18} className="text-[#D4AF37]" /> : <Square size={18} />}
                      </button>
                    ) : <span className="min-w-[24px]" />}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-slate-100">{r.name}</h3>
                        <Badge tone="slate">{r.category}</Badge>
                        {!r.website && <Badge tone="amber">No website</Badge>}
                        {r.inCrm && <Badge tone="emerald">In CRM</Badge>}
                      </div>
                      {r.address && <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1"><MapPin size={10} /> {r.address}</p>}
                      {r.needs.length > 0 && <p className="text-[11px] text-amber-300/90 mt-1">Gaps: {r.needs.join(" · ")}</p>}
                      <p className="text-[11px] text-slate-400 mt-1">Offer: {r.offers.slice(0, 2).join(" · ")}</p>

                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {r.links.whatsapp && (
                          <a href={r.links.whatsapp} target="_blank" rel="noopener noreferrer" className={cn(actionCls, "border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10")}>
                            <MessageCircle size={13} /> WhatsApp
                          </a>
                        )}
                        {r.links.call && (
                          <a href={r.links.call} className={cn(actionCls, "border-blue-500/30 text-blue-400 hover:bg-blue-500/10")}>
                            <Phone size={13} /> {r.phone}
                          </a>
                        )}
                        {r.links.email && (
                          <a href={r.links.email} className={cn(actionCls, "border-violet-500/30 text-violet-400 hover:bg-violet-500/10")}>
                            <Mail size={13} /> Email
                          </a>
                        )}
                        {!r.phone && (
                          <a href={r.links.maps} target="_blank" rel="noopener noreferrer" className={cn(actionCls, "border-crm-border text-slate-300 hover:bg-white/[0.05]")}>
                            <ExternalLink size={13} /> Find phone on Google Maps
                          </a>
                        )}
                        {r.website && (
                          <a href={r.website} target="_blank" rel="noopener noreferrer" className={cn(actionCls, "border-crm-border text-slate-300 hover:bg-white/[0.05]")}>
                            <Globe size={13} /> Website
                          </a>
                        )}
                        <button type="button" onClick={() => copy(r.whatsapp_text, r.sourceId)} className={cn(actionCls, "border-crm-border text-slate-300 hover:bg-white/[0.05]")}>
                          {copied === r.sourceId ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />} Copy message
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )
      )}

      <Card title="Automatic daily search" icon={<History size={14} className="text-[#D4AF37]" />}
        subtitle="Runs every day on your saved searches; found businesses are saved to Leads with a call task each.">
        {runs.length === 0 ? (
          <p className="text-xs text-slate-500">No automatic runs yet. They appear here once the daily job runs.</p>
        ) : (
          <ul className="divide-y divide-white/[0.05]">
            {runs.map((run) => (
              <li key={run.ran_at} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-300">{new Date(run.ran_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
                <span className="text-slate-500 truncate max-w-[50%]">{run.queries.join(", ")}</span>
                <span className="text-emerald-400">{run.saved} saved</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
