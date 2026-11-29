"use client";
// Connect / edit a mailbox (IMAP + SMTP). The server tests both connections before saving.
import { useState } from "react";
import { Loader2, ShieldCheck, Trash2, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { getAccessToken } from "@/lib/security/clientSession";
import { saveMailAccount, removeMailAccount } from "@/lib/actions/mail";
import { MAIL_PRESETS, type MailAccountView } from "@/lib/mail/types";

const input = "w-full min-h-[44px] rounded-xl bg-white/[0.03] border border-white/[0.08] px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus-visible:border-[#c9a84c]/60 focus-visible:ring-2 focus-visible:ring-[#c9a84c]/30";

type Form = {
  preset: string; label: string; email: string; fromName: string; username: string; password: string;
  imapHost: string; imapPort: number; imapSecure: boolean; smtpHost: string; smtpPort: number; smtpSecure: boolean; signature: string;
};

function fromAccount(a?: MailAccountView): Form {
  const p = MAIL_PRESETS[0];
  if (!a) return { preset: p.key, label: "", email: "", fromName: "", username: "", password: "", imapHost: p.imapHost, imapPort: p.imapPort, imapSecure: p.imapSecure, smtpHost: p.smtpHost, smtpPort: p.smtpPort, smtpSecure: p.smtpSecure, signature: "" };
  const match = MAIL_PRESETS.find((x) => x.imapHost === a.imapHost && x.smtpHost === a.smtpHost);
  return { preset: match?.key ?? "custom", label: a.label, email: a.email, fromName: a.fromName, username: a.username, password: a.passwordHint, imapHost: a.imapHost, imapPort: a.imapPort, imapSecure: a.imapSecure, smtpHost: a.smtpHost, smtpPort: a.smtpPort, smtpSecure: a.smtpSecure, signature: a.signature };
}

export default function MailAccountForm({ account, onSaved, onRemoved, onCancel }: {
  account?: MailAccountView; onSaved: (id: string) => void; onRemoved?: () => void; onCancel?: () => void;
}) {
  const [f, setF] = useState<Form>(() => fromAccount(account));
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmRemove, setConfirmRemove] = useState(false);
  const preset = MAIL_PRESETS.find((p) => p.key === f.preset) ?? MAIL_PRESETS[MAIL_PRESETS.length - 1];
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  function pickPreset(key: string) {
    const p = MAIL_PRESETS.find((x) => x.key === key);
    if (!p) return;
    setF((x) => ({ ...x, preset: key, ...(key === "custom" ? {} : { imapHost: p.imapHost, imapPort: p.imapPort, imapSecure: p.imapSecure, smtpHost: p.smtpHost, smtpPort: p.smtpPort, smtpSecure: p.smtpSecure }) }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("save"); setError(""); setErrors({});
    try {
      const { preset: _p, ...payload } = f;
      void _p;
      const r = await saveMailAccount({ ...payload, id: account?.id }, getAccessToken());
      if (r.ok) onSaved(r.id);
      else { setError(r.error); setErrors(r.errors ?? {}); }
    } catch {
      setError("Couldn't reach the server — check your connection and try again.");
    } finally { setBusy(null); }
  }

  async function remove() {
    if (!account || busy) return;
    setBusy("remove"); setError("");
    const r = await removeMailAccount(account.id, getAccessToken()).catch(() => ({ ok: false as const, error: "Couldn't remove this mailbox." }));
    setBusy(null);
    if (r.ok) onRemoved?.(); else setError(r.error);
  }

  const field = (id: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <div className="space-y-1.5">
      <label htmlFor={`mf-${id}`} className="block text-xs font-semibold text-slate-300">{label}</label>
      <input id={`mf-${id}`} className={input} value={String(f[id])} aria-invalid={Boolean(errors[id])}
        aria-describedby={errors[id] ? `mf-${id}-err` : undefined}
        onChange={(e) => set(id, (props.type === "number" ? Number(e.target.value) : e.target.value) as never)} {...props} />
      {errors[id] ? <p id={`mf-${id}-err`} className="text-[11px] text-rose-400">{errors[id]}</p> : hint ? <p className="text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );

  return (
    <form onSubmit={save} className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5" noValidate>
      <div>
        <h2 className="text-lg font-black text-white">{account ? "Mailbox settings" : "Connect your mailbox"}</h2>
        <p className="text-xs text-slate-500 mt-1">Read, search and reply to your email inside the CRM. Only you can see this mailbox.</p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mf-preset" className="block text-xs font-semibold text-slate-300">Email provider</label>
        <select id="mf-preset" className={input} value={f.preset} onChange={(e) => pickPreset(e.target.value)}>
          {MAIL_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <p className="text-[11px] text-slate-500">{preset.help}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {field("email", "Email address", { type: "email", inputMode: "email", autoComplete: "off", placeholder: "info@yourdomain.com" })}
        {field("fromName", "Your name (shown to recipients)", { autoComplete: "off", placeholder: "KVL Business Solutions" })}
        {field("password", "Mailbox password", { type: "text", autoComplete: "off", spellCheck: false, style: { WebkitTextSecurity: "disc" } as React.CSSProperties, placeholder: account ? "Leave as is to keep it" : "" }, account ? "Leave unchanged to keep the saved password." : "Stored encrypted. Never shown again.")}
        {field("username", "Login username (optional)", { autoComplete: "off", placeholder: "Same as the email address" })}
      </div>

      <details className="rounded-2xl border border-white/[0.06] bg-white/[0.015] p-4" open={f.preset === "custom" || Boolean(errors.imapHost || errors.smtpHost)}>
        <summary className="cursor-pointer text-xs font-semibold text-slate-300 min-h-[28px]">Server settings</summary>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_110px_auto] gap-3 mt-3 items-end">
          {field("imapHost", "Incoming (IMAP) server", { autoComplete: "off" })}
          {field("imapPort", "Port", { type: "number", inputMode: "numeric" })}
          <label className="flex items-center gap-2 min-h-[44px] text-xs text-slate-300"><input type="checkbox" className="accent-[#c9a84c]" checked={f.imapSecure} onChange={(e) => set("imapSecure", e.target.checked)} /> SSL</label>
          {field("smtpHost", "Outgoing (SMTP) server", { autoComplete: "off" })}
          {field("smtpPort", "Port", { type: "number", inputMode: "numeric" })}
          <label className="flex items-center gap-2 min-h-[44px] text-xs text-slate-300"><input type="checkbox" className="accent-[#c9a84c]" checked={f.smtpSecure} onChange={(e) => set("smtpSecure", e.target.checked)} /> SSL</label>
        </div>
      </details>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {field("label", "Label (optional)", { autoComplete: "off", placeholder: "Sales inbox" })}
        <div className="space-y-1.5 sm:col-span-2">
          <label htmlFor="mf-signature" className="block text-xs font-semibold text-slate-300">Signature (optional)</label>
          <textarea id="mf-signature" rows={3} className={input} value={f.signature} onChange={(e) => set("signature", e.target.value)} placeholder={"Kamar Alam\nKVL Business Solutions\n+91 …"} />
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-px" aria-hidden /> {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={Boolean(busy)}
          className="min-h-[44px] px-5 rounded-xl bg-[#c9a84c] text-[#0b0f17] text-sm font-bold flex items-center gap-2 hover:bg-[#d6b75c] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/60">
          {busy === "save" ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <ShieldCheck size={15} aria-hidden />}
          {busy === "save" ? "Testing connection…" : account ? "Save" : "Test & connect"}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="min-h-[44px] px-4 rounded-xl border border-white/10 text-sm text-slate-300 hover:border-white/20">Cancel</button>}
        {account && (confirmRemove ? (
          <span className="flex items-center gap-2 ml-auto text-xs text-rose-300">
            Remove this mailbox from the CRM? Your emails stay on the mail server.
            <button type="button" onClick={remove} disabled={Boolean(busy)} className="min-h-[44px] px-3 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 font-semibold">{busy === "remove" ? "Removing…" : "Remove"}</button>
            <button type="button" onClick={() => setConfirmRemove(false)} className="min-h-[44px] px-3 rounded-xl border border-white/10 text-slate-300">Keep</button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmRemove(true)} className={cn("ml-auto min-h-[44px] px-3 rounded-xl text-xs text-rose-400 hover:bg-rose-500/10 flex items-center gap-1.5")}>
            <Trash2 size={13} aria-hidden /> Remove mailbox
          </button>
        ))}
      </div>
    </form>
  );
}
