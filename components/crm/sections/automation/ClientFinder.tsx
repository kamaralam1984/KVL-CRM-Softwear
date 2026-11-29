"use client";
// Automation ▸ Client Finder — settings + history for the daily job that searches each area for
// businesses KVL can help, saves the best ones as leads, and emails them (with unsubscribe).
import { useCallback, useEffect, useState } from "react";
import { Search, Mail, PhoneCall, MessageCircle, Smartphone, Loader2, Play, Save, CheckCircle2, AlertTriangle, RefreshCw, MapPin, Building2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { getAccessToken } from "@/lib/security/clientSession";
import { getClientFinder, saveClientFinderSettings, type ClientFinderSnapshot } from "@/lib/actions/clientFinder";
import type { ClientFinderConfig } from "@/lib/leadgen/clientFinder";
import type { OutreachChannel } from "@/lib/leadgen/outreach/types";

/** Business types KVL's playbook (lib/leadgen/insights.ts) has a tailored pitch for. */
const KVL_TYPES = [
  "schools", "coaching institutes", "colleges", "hospitals", "clinics", "dental clinics", "diagnostic labs",
  "restaurants", "hotels", "gyms", "salons", "real estate agents", "builders", "transport companies",
  "factories", "retail shops", "car dealers", "chartered accountants", "lawyers",
];

const CHANNEL_META: Record<OutreachChannel, { label: string; icon: typeof Mail; hint: string }> = {
  email: { label: "Email", icon: Mail, hint: "Sent automatically, with an unsubscribe link" },
  call: { label: "Call task", icon: PhoneCall, hint: "A task with a call script for your team" },
  whatsapp: { label: "WhatsApp", icon: MessageCircle, hint: "From your connected WhatsApp number, spaced out, with STOP opt-out" },
  sms: { label: "SMS", icon: Smartphone, hint: "Needs an SMS provider and DLT-approved templates" },
};

type Form = {
  enabled: boolean; areas: string; businessTypes: string; idealCustomer: string;
  dailyTarget: number; searchesPerRun: number; channels: OutreachChannel[]; whatsappPerDay: number;
  senderName: string; senderCompany: string; offer: string; calendarLink: string;
  resendApiKey: string; fromEmail: string; replyTo: string;
};

const toForm = (c: ClientFinderConfig): Form => ({
  enabled: c.enabled, areas: c.areas.join("\n"), businessTypes: c.businessTypes.join("\n"),
  idealCustomer: c.idealCustomer, dailyTarget: c.dailyTarget, searchesPerRun: c.searchesPerRun, channels: c.channels, whatsappPerDay: c.whatsappPerDay,
  senderName: c.sender.senderName, senderCompany: c.sender.senderCompany, offer: c.sender.offer,
  calendarLink: c.sender.calendarLink ?? "", resendApiKey: c.email.resendApiKey, fromEmail: c.email.fromEmail, replyTo: c.email.replyTo,
});

const fromForm = (f: Form) => ({
  enabled: f.enabled, areas: f.areas.split(/[\n,]/), businessTypes: f.businessTypes.split(/[\n,]/),
  idealCustomer: f.idealCustomer, dailyTarget: f.dailyTarget, searchesPerRun: f.searchesPerRun, channels: f.channels, whatsappPerDay: f.whatsappPerDay,
  sender: { senderName: f.senderName, senderCompany: f.senderCompany, offer: f.offer, calendarLink: f.calendarLink },
  email: { resendApiKey: f.resendApiKey, fromEmail: f.fromEmail, replyTo: f.replyTo },
});

const fmt = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

type RunResult = { ok?: boolean; error?: string; saved?: number; sourced?: number; outreach?: { channel: string; status: string }[] };

const input = "w-full min-h-[44px] rounded-xl bg-white/[0.03] border border-white/[0.08] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus-visible:border-[#c9a84c]/60 focus-visible:ring-2 focus-visible:ring-[#c9a84c]/30";

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[11px] font-semibold text-slate-300">{label}</label>
      {children}
      {error ? <p id={`${id}-err`} className="text-[10px] text-rose-400">{error}</p> : hint ? <p className="text-[10px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

function Card({ title, icon: Icon, children }: { title: string; icon: typeof Mail; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/[0.06] bg-white/[0.015] p-4 space-y-4">
      <h3 className="flex items-center gap-2 text-xs font-bold text-white"><Icon size={13} className="text-[#c9a84c]" aria-hidden /> {title}</h3>
      {children}
    </section>
  );
}

export default function ClientFinder() {
  const [snap, setSnap] = useState<ClientFinderSnapshot | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async (resetForm: boolean) => {
    try {
      const s = await getClientFinder(getAccessToken());
      setSnap(s);
      if (resetForm) { setForm(toForm(s.config)); setDirty(false); }
      setLoadError("");
    } catch {
      setLoadError("Couldn't load Client Finder settings. Your role may not have access to Automation.");
    }
  }, []);
  useEffect(() => { const t = setTimeout(() => load(true), 0); return () => clearTimeout(t); }, [load]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm((f) => (f ? { ...f, [k]: v } : f)); setDirty(true); };

  async function save(next?: Form) {
    const f = next ?? form;
    if (!f || saving) return;
    setSaving(true); setNotice(null);
    try {
      const r = await saveClientFinderSettings(fromForm(f), getAccessToken());
      if (r.ok) { setErrors({}); setNotice({ kind: "ok", text: "Settings saved." }); await load(true); }
      else { setErrors(r.errors ?? {}); setNotice({ kind: "err", text: r.error }); }
    } catch {
      setNotice({ kind: "err", text: "Couldn't save — check your connection and try again." });
    } finally { setSaving(false); }
  }

  async function runNow() {
    if (running) return;
    if (dirty) { setNotice({ kind: "err", text: "Save your changes first, then run." }); return; }
    setRunning(true); setNotice(null);
    try {
      const token = getAccessToken();
      const res = await fetch("/api/leadgen/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ outreach: "configured", background: true }),
      });
      const data = (await res.json().catch(() => ({}))) as RunResult & { started?: boolean };
      if (!res.ok || data.ok === false) throw new Error(data.error || `Run failed (${res.status})`);
      if (data.started) {
        setNotice({ kind: "ok", text: `Started — searching ${snap?.todaysSearches.length ?? 0} area/business combinations. This takes a few minutes; the result appears under Recent runs.` });
        // Poll the history until the new run is logged (up to ~10 minutes).
        const before = snap?.runs[0]?.id ?? 0;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 15_000));
          const s = await getClientFinder(getAccessToken()).catch(() => null);
          if (s) setSnap(s);
          const latest = s?.runs[0];
          if (latest && latest.id !== before) {
            setNotice({ kind: "ok", text: `Done — found ${latest.sourced} businesses · ${latest.saved} new leads saved · ${latest.outreach} outreach actions.` });
            break;
          }
        }
        return;
      }
      const sent = (data.outreach ?? []).filter((o) => o.channel === "email" && o.status === "sent").length;
      const tasks = (data.outreach ?? []).filter((o) => o.status === "task_created").length;
      setNotice({ kind: "ok", text: `Found ${data.sourced ?? 0} businesses · ${data.saved ?? 0} new leads saved · ${sent} emails sent · ${tasks} call tasks.` });
      await load(false);
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : "Run failed." });
    } finally { setRunning(false); }
  }

  if (loadError) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertTriangle size={20} className="text-rose-400" aria-hidden />
        <p className="text-xs text-slate-400 max-w-sm">{loadError}</p>
        <button onClick={() => load(true)} className="min-h-[44px] px-4 rounded-xl border border-white/10 text-xs text-slate-300 hover:border-[#c9a84c]/50">Retry</button>
      </div>
    );
  }
  if (!snap || !form) {
    return (
      <div className="h-full p-4 space-y-3" role="status" aria-live="polite">
        <span className="sr-only">Loading Client Finder…</span>
        {[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-2xl bg-white/[0.03] animate-pulse" />)}
      </div>
    );
  }

  const stats = [
    { label: "Searches", value: `${snap.totalSearches}`, sub: `covered every ${snap.rotationDays || 0} day${snap.rotationDays === 1 ? "" : "s"}` },
    { label: "Leads (30 days)", value: `${snap.leadsFound30d}`, sub: "saved to Leads" },
    { label: "Email", value: snap.emailReady ? "Ready" : "Not set up", sub: snap.emailReady ? "sending enabled" : "add a Resend key below", warn: !snap.emailReady },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-4 space-y-4 max-w-5xl mx-auto pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {/* header */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <div>
            <h2 className="text-sm font-black text-white flex items-center gap-2"><Search size={14} className="text-[#c9a84c]" aria-hidden /> Client Finder</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Every day: search your areas for businesses, save the best as leads, and reach out automatically.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button" role="switch" aria-checked={form.enabled}
              onClick={() => { const next = { ...form, enabled: !form.enabled }; setForm(next); save(next); }}
              disabled={saving}
              className={cn("min-h-[44px] px-4 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-60",
                form.enabled ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-white/10 bg-white/[0.03] text-slate-400")}
            >
              <span className={cn("h-2 w-2 rounded-full", form.enabled ? "bg-emerald-400" : "bg-slate-500")} aria-hidden />
              {form.enabled ? "Daily run: On" : "Daily run: Off"}
            </button>
            <button
              type="button" onClick={runNow} disabled={running}
              className="min-h-[44px] px-4 rounded-xl bg-[#c9a84c] text-[#0b0f17] text-xs font-bold flex items-center gap-2 hover:bg-[#d6b75c] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/60"
            >
              {running ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Play size={13} aria-hidden />}
              {running ? "Finding clients…" : "Run now"}
            </button>
          </div>
        </div>

        {notice && (
          <div role="status" aria-live="polite" className={cn("rounded-xl border px-3 py-2 text-[11px] flex items-start gap-2",
            notice.kind === "ok" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-rose-500/30 bg-rose-500/10 text-rose-300")}>
            {notice.kind === "ok" ? <CheckCircle2 size={13} className="mt-px shrink-0" aria-hidden /> : <AlertTriangle size={13} className="mt-px shrink-0" aria-hidden />}
            {notice.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-2xl border border-white/[0.06] bg-white/[0.015] p-3">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">{s.label}</p>
              <p className={cn("text-lg font-black mt-0.5", s.warn ? "text-amber-300" : "text-white")}>{s.value}</p>
              <p className="text-[10px] text-slate-500">{s.sub}</p>
            </div>
          ))}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card title="Where to search" icon={MapPin}>
              <Field id="cf-areas" label="Cities / areas (one per line)" error={errors.areas} hint="Districts, cities or towns — e.g. Patna, Gaya, Lucknow. Each day covers the next few, area by area.">
                <textarea id="cf-areas" rows={5} className={input} value={form.areas} onChange={(e) => set("areas", e.target.value)}
                  aria-invalid={Boolean(errors.areas)} aria-describedby={errors.areas ? "cf-areas-err" : undefined} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field id="cf-per-run" label="Searches per day" hint="1–30">
                  <input id="cf-per-run" type="number" inputMode="numeric" min={1} max={30} className={input} value={form.searchesPerRun}
                    onChange={(e) => set("searchesPerRun", Number(e.target.value))} />
                </Field>
                <Field id="cf-target" label="New leads per day" hint="1–100, best first">
                  <input id="cf-target" type="number" inputMode="numeric" min={1} max={100} className={input} value={form.dailyTarget}
                    onChange={(e) => set("dailyTarget", Number(e.target.value))} />
                </Field>
              </div>
              <p className="text-[10px] text-slate-500">Today&apos;s searches: {snap.todaysSearches.join(" · ") || "—"}</p>
            </Card>

            <Card title="Who to look for" icon={Building2}>
              <Field id="cf-types" label="Business types (one per line)" error={errors.businessTypes}>
                <textarea id="cf-types" rows={5} className={input} value={form.businessTypes} onChange={(e) => set("businessTypes", e.target.value)}
                  aria-invalid={Boolean(errors.businessTypes)} aria-describedby={errors.businessTypes ? "cf-types-err" : undefined} />
              </Field>
              <button type="button" onClick={() => set("businessTypes", KVL_TYPES.join("\n"))}
                className="min-h-[44px] px-3 rounded-xl border border-[#c9a84c]/30 text-[11px] text-[#c9a84c] hover:bg-[#c9a84c]/10">
                Use KVL&apos;s recommended types ({KVL_TYPES.length})
              </button>
              <Field id="cf-icp" label="Ideal client (used to rank leads)">
                <textarea id="cf-icp" rows={3} className={input} value={form.idealCustomer} onChange={(e) => set("idealCustomer", e.target.value)} />
              </Field>
            </Card>

            <Card title="Outreach" icon={Mail}>
              <fieldset className="space-y-2">
                <legend className="text-[11px] font-semibold text-slate-300 mb-1.5">Channels</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(Object.keys(CHANNEL_META) as OutreachChannel[]).map((c) => {
                    const M = CHANNEL_META[c];
                    const on = form.channels.includes(c);
                    return (
                      <label key={c} className={cn("min-h-[44px] flex items-start gap-2 rounded-xl border px-3 py-2 cursor-pointer",
                        on ? "border-[#c9a84c]/50 bg-[#c9a84c]/[0.06]" : "border-white/[0.08]")}>
                        <input type="checkbox" className="mt-0.5 accent-[#c9a84c]" checked={on}
                          onChange={() => set("channels", on ? form.channels.filter((x) => x !== c) : [...form.channels, c])} />
                        <span>
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200"><M.icon size={11} aria-hidden /> {M.label}</span>
                          <span className="block text-[10px] text-slate-500">{M.hint}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {errors.channels && <p className="text-[10px] text-rose-400">{errors.channels}</p>}
              </fieldset>
              {form.channels.includes("whatsapp") && (
                <Field id="cf-wa" label="WhatsApp messages per day" hint="1–50. Keep it low (10–20): many cold messages in a day can get the number banned by WhatsApp. The rest get a click-to-WhatsApp link in their call task.">
                  <input id="cf-wa" type="number" inputMode="numeric" min={1} max={50} className={input} value={form.whatsappPerDay}
                    onChange={(e) => set("whatsappPerDay", Number(e.target.value))} />
                </Field>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field id="cf-sname" label="Sender name">
                  <input id="cf-sname" className={input} autoComplete="name" value={form.senderName} onChange={(e) => set("senderName", e.target.value)} />
                </Field>
                <Field id="cf-scompany" label="Company">
                  <input id="cf-scompany" className={input} autoComplete="organization" value={form.senderCompany} onChange={(e) => set("senderCompany", e.target.value)} />
                </Field>
              </div>
              <Field id="cf-offer" label="What you offer (one line)">
                <textarea id="cf-offer" rows={2} className={input} value={form.offer} onChange={(e) => set("offer", e.target.value)} />
              </Field>
              <Field id="cf-cal" label="Booking link (optional)" error={errors.calendarLink}>
                <input id="cf-cal" type="url" inputMode="url" autoComplete="off" className={input} placeholder="https://calendly.com/…" value={form.calendarLink}
                  onChange={(e) => set("calendarLink", e.target.value)} aria-invalid={Boolean(errors.calendarLink)} />
              </Field>
            </Card>

            <Card title="Email sending (Resend)" icon={Mail}>
              <p className="text-[10px] text-slate-500 -mt-2">
                Emails go out through Resend from your own domain. Verify the domain at resend.com, then paste an API key here. The key is stored encrypted and never shown again.
              </p>
              {!snap.canStoreSecrets && <p className="text-[10px] text-amber-300">The server has no encryption key (AUTH_JWT_SECRET), so an API key can&apos;t be saved yet.</p>}
              <Field id="cf-key" label="Resend API key">
                <input id="cf-key" type="text" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" style={{ WebkitTextSecurity: "disc" } as React.CSSProperties} className={input} placeholder="re_…" value={form.resendApiKey}
                  onChange={(e) => set("resendApiKey", e.target.value)} />
              </Field>
              <Field id="cf-from" label="From" error={errors.fromEmail} hint="e.g. KVL Business Solutions <hello@kvlbusinesssolutions.com>">
                <input id="cf-from" className={input} autoComplete="off" value={form.fromEmail} onChange={(e) => set("fromEmail", e.target.value)} aria-invalid={Boolean(errors.fromEmail)} />
              </Field>
              <Field id="cf-reply" label="Replies go to (optional)" error={errors.replyTo}>
                <input id="cf-reply" type="email" inputMode="email" autoComplete="email" className={input} value={form.replyTo} onChange={(e) => set("replyTo", e.target.value)} />
              </Field>
            </Card>
          </div>

          <div className="sticky bottom-0 -mx-4 px-4 py-3 bg-[#0d1420]/95 border-t border-white/[0.06] flex items-center justify-between gap-3">
            <p className="text-[10px] text-slate-500">{dirty ? "Unsaved changes" : snap.savedAt ? `Saved ${fmt(snap.savedAt)}` : "Using server defaults"}</p>
            <button type="submit" disabled={saving || !dirty}
              className="min-h-[44px] px-5 rounded-xl border border-[#c9a84c]/60 text-[#c9a84c] text-xs font-bold flex items-center gap-2 hover:bg-[#c9a84c]/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/60">
              {saving ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Save size={13} aria-hidden />} Save settings
            </button>
          </div>
        </form>

        <section className="rounded-2xl border border-white/[0.06] bg-white/[0.015] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold text-white">Recent runs</h3>
            <button onClick={() => load(false)} aria-label="Refresh run history" className="h-11 w-11 grid place-items-center rounded-xl text-slate-500 hover:text-slate-300">
              <RefreshCw size={13} aria-hidden />
            </button>
          </div>
          {snap.runs.length === 0 ? (
            <p className="text-[11px] text-slate-500 py-4 text-center">No runs yet. Press “Run now” or wait for the daily run.</p>
          ) : (
            <ul className="divide-y divide-white/[0.05]">
              {snap.runs.map((r) => (
                <li key={r.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                  <span className="text-[11px] text-slate-300 sm:w-32 shrink-0">{fmt(r.ranAt)}</span>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 sm:w-16 shrink-0">{r.trigger || "run"}</span>
                  <span className="text-[11px] text-slate-400 flex-1 truncate" title={r.queries.join(" · ")}>{r.queries.join(" · ") || "inbound only"}</span>
                  <span className="text-[11px] text-slate-300 shrink-0">{r.sourced} found · <b className="text-white">{r.saved} saved</b> · {r.outreach} outreach</span>
                  {r.error && <span className="text-[10px] text-rose-400">{r.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
