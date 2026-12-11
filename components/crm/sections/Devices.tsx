"use client";
// Devices — company-owned phones running the Maxness Device Agent (AirDroid-style monitoring, admins only).
// Enrol a phone with a one-time code, watch notifications / calls / location / health, play call recordings,
// lock to company apps (kiosk), and — Super Admin only — release (unlock + remove) a phone.
import { useCallback, useEffect, useState } from "react";
import {
  Smartphone, BatteryCharging, Battery, Wifi, WifiOff, Bell, Phone, MapPin, Activity,
  ShieldAlert, Plus, RefreshCw, Lock, LockOpen, Mic, ScreenShare, PhoneMissed, PhoneIncoming, PhoneOutgoing, Copy, X, Download,
} from "lucide-react";
import {
  listDevices, createDevice, regenEnrollCode, deviceEvents, deviceFiles, sendDeviceCommand,
  type DeviceView, type DeviceEventView, type DeviceFileView,
} from "@/lib/actions/devices";
import type { DeviceCommandKind } from "@/lib/devices/core";
import { getAccessToken } from "@/lib/security/clientSession";
import { useToast } from "@/components/crm/ToastSystem";

const tok = () => getAccessToken();
const GOLD = "#c9a84c";
const timeFmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now"; if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
};

function Chip({ icon: Icon, label, tone = "slate" }: { icon: typeof Bell; label: string; tone?: "slate" | "green" | "red" | "amber" }) {
  const c = tone === "green" ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
    : tone === "red" ? "text-rose-400 border-rose-500/30 bg-rose-500/10"
    : tone === "amber" ? "text-amber-400 border-amber-500/30 bg-amber-500/10"
    : "text-slate-400 border-white/10 bg-white/[0.03]";
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border ${c}`}><Icon size={11} aria-hidden />{label}</span>;
}

export default function Devices() {
  const toast = useToast();
  const [devices, setDevices] = useState<DeviceView[] | null>(null);
  const [allowed, setAllowed] = useState(true);
  // Hides the Release button; the server re-checks Super Admin on every release, so this is cosmetic only.
  const [superAdmin] = useState(() => { try { return JSON.parse(localStorage.getItem("crm_user") || "{}")?.role === "Super Admin"; } catch { return false; } });
  const [open, setOpen] = useState<string | null>(null);
  const [showEnrol, setShowEnrol] = useState(false);

  const load = useCallback(async () => {
    const r = await listDevices(tok());
    setAllowed(r.allowed); setDevices(r.devices);
  }, []);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (!document.hidden) load(); }, 20_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  if (!allowed) return <div className="p-6"><p className="text-sm text-slate-400">Only admins can manage company devices.</p></div>;

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-semibold text-white flex items-center gap-2"><Smartphone size={20} style={{ color: GOLD }} aria-hidden /> Company Devices</h1>
          <p className="text-xs text-slate-400 mt-1">Phones you give your team, monitored with the Maxness Device Agent. Company-owned devices only, with the person&apos;s knowledge.</p>
        </div>
        <button onClick={() => setShowEnrol(true)} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-black" style={{ background: GOLD }}>
          <Plus size={15} aria-hidden /> Add phone
        </button>
      </div>

      {devices === null ? (
        <div className="grid gap-3 sm:grid-cols-2">{[0, 1].map((i) => <div key={i} className="h-36 rounded-xl border border-white/[0.06] bg-white/[0.02] animate-pulse motion-reduce:animate-none" />)}</div>
      ) : devices.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-8 text-center">
          <Smartphone size={28} className="mx-auto text-slate-600 mb-2" aria-hidden />
          <p className="text-sm text-slate-300">No company phone is connected yet.</p>
          <p className="text-xs text-slate-500 mt-1">Add a phone to get a one-time code, then type it into the Maxness Device Agent on that phone.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {devices.map((d) => <DeviceCard key={d.id} d={d} onOpen={() => setOpen(d.id)} />)}
        </div>
      )}

      {showEnrol && <EnrolDialog onClose={() => setShowEnrol(false)} onDone={load} />}
      {open && <DeviceDrawer deviceId={open} superAdmin={superAdmin} onClose={() => setOpen(null)} onChange={load} toast={toast} />}
    </div>
  );
}

function DeviceCard({ d, onOpen }: { d: DeviceView; onOpen: () => void }) {
  const battery = typeof d.state.battery === "number" ? (d.state.battery as number) : null;
  const charging = d.state.charging === true;
  const net = String(d.state.network ?? "");
  const ownerLost = d.status === "active" && d.state.deviceOwner === false;
  return (
    <button onClick={onOpen} className="text-left rounded-xl border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04] transition-colors p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a84c]/50">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate">{d.name}</p>
          <p className="text-[11px] text-slate-400 truncate">{d.assignedTo || "unassigned"}{d.model ? ` · ${d.model}` : ""}</p>
        </div>
        {d.status === "pending" ? <Chip icon={RefreshCw} label="waiting to connect" tone="amber" />
          : d.online ? <Chip icon={Wifi} label="online" tone="green" /> : <Chip icon={WifiOff} label={`offline · ${ago(d.lastSeenAt)}`} tone="red" />}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 mt-3">
        {battery != null && <Chip icon={charging ? BatteryCharging : Battery} label={`${battery}%`} tone={battery < 15 && !charging ? "red" : "slate"} />}
        {net && <Chip icon={Wifi} label={net} />}
        {d.status === "active" && d.state.kiosk === true && <Chip icon={Lock} label="app lock on" tone="green" />}
        {ownerLost && <Chip icon={ShieldAlert} label="not protected" tone="red" />}
        {d.pendingCommands > 0 && <Chip icon={Activity} label={`${d.pendingCommands} pending`} tone="amber" />}
      </div>
    </button>
  );
}

function CodeBox({ code, onClose }: { code: string; onClose?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-[#c9a84c]/40 bg-[#c9a84c]/[0.06] p-4 text-center">
      <p className="text-[11px] text-slate-300 mb-2">Type this code into the Maxness Device Agent on the phone (valid 30 minutes):</p>
      <div className="flex items-center justify-center gap-2">
        <span className="text-2xl font-mono font-bold tracking-[0.3em] text-white">{code.replace(/(\d{4})(\d{4})/, "$1 $2")}</span>
        <button aria-label="Copy code" onClick={() => { navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); }} className="p-1.5 rounded-md hover:bg-white/10 text-slate-300"><Copy size={15} /></button>
      </div>
      {copied && <p className="text-[10px] text-emerald-400 mt-1">Copied</p>}
      {onClose && <button onClick={onClose} className="mt-3 text-[11px] text-slate-400 hover:text-white">Done</button>}
    </div>
  );
}

function EnrolDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [who, setWho] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async () => {
    setBusy(true); setErr("");
    const r = await createDevice(name, who, tok());
    setBusy(false);
    if (!r.ok) { setErr(r.error ?? "Could not create the device"); return; }
    setCode(r.code!); onDone();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4" onClick={onClose}>
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-white/10 bg-[#13151a] p-5" style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4"><h2 className="text-base font-semibold text-white">Add a company phone</h2><button aria-label="Close" onClick={onClose} className="p-1 text-slate-400 hover:text-white"><X size={18} /></button></div>
        {code ? <CodeBox code={code} onClose={onClose} /> : (
          <div className="flex flex-col gap-3">
            <label className="block"><span className="text-[11px] text-slate-400 mb-1 block">Device name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ravi — Patna field phone" className="w-full px-3 py-2.5 rounded-lg bg-white/[0.05] border border-white/[0.08] text-sm text-slate-100 outline-none focus:border-[#c9a84c]/50" /></label>
            <label className="block"><span className="text-[11px] text-slate-400 mb-1 block">Given to (optional)</span>
              <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Salesperson name" className="w-full px-3 py-2.5 rounded-lg bg-white/[0.05] border border-white/[0.08] text-sm text-slate-100 outline-none focus:border-[#c9a84c]/50" /></label>
            {err && <p className="text-[11px] text-rose-400">{err}</p>}
            <button onClick={submit} disabled={busy || !name.trim()} className="mt-1 py-2.5 rounded-lg text-sm font-semibold text-black disabled:opacity-40" style={{ background: GOLD }}>{busy ? "Creating…" : "Get enrolment code"}</button>
            <p className="text-[10px] text-slate-500">You&apos;ll get an 8-digit code to type into the Device Agent app on that phone. Install the agent from the APK you were given, open it, and enter the code.</p>
          </div>
        )}
      </div>
    </div>
  );
}

const CALL_ICON: Record<string, typeof Phone> = { incoming: PhoneIncoming, outgoing: PhoneOutgoing, missed: PhoneMissed, rejected: PhoneMissed };
type Tab = "notification" | "call" | "location" | "health" | "alert" | "recording";

function DeviceDrawer({ deviceId, superAdmin, onClose, onChange, toast }: { deviceId: string; superAdmin: boolean; onClose: () => void; onChange: () => void; toast: ReturnType<typeof useToast> }) {
  const [tab, setTab] = useState<Tab>("notification");
  const [events, setEvents] = useState<DeviceEventView[]>([]);
  const [files, setFiles] = useState<DeviceFileView[]>([]);
  const [dev, setDev] = useState<DeviceView | null>(null);
  const [busy, setBusy] = useState("");

  const refresh = useCallback(async () => {
    const list = await listDevices(tok());
    setDev(list.devices.find((x) => x.id === deviceId) ?? null);
    if (tab === "recording") setFiles(await deviceFiles(deviceId, "recording", 50, tok()));
    else setEvents(await deviceEvents(deviceId, tab, 100, tok()));
  }, [deviceId, tab]);
  useEffect(() => { const t = setTimeout(refresh, 0); return () => clearTimeout(t); }, [refresh]);

  const cmd = async (kind: DeviceCommandKind, label: string) => {
    setBusy(kind);
    const r = await sendDeviceCommand(deviceId, kind, tok());
    setBusy("");
    if (r.ok) { toast.success(`${label} sent — the phone will apply it within ~2 minutes`); onChange(); refresh(); }
    else toast.error(r.error ?? "Could not send the command");
  };

  const pending = dev?.status === "pending";
  const kiosk = dev?.state.kiosk === true;
  const TABS: { id: Tab; label: string; icon: typeof Bell }[] = [
    { id: "notification", label: "Notifications", icon: Bell }, { id: "call", label: "Calls", icon: Phone },
    { id: "recording", label: "Recordings", icon: Mic }, { id: "location", label: "Location", icon: MapPin },
    { id: "health", label: "Health", icon: Activity }, { id: "alert", label: "Alerts", icon: ShieldAlert },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <div className="w-full sm:max-w-lg h-full bg-[#13151a] border-l border-white/10 flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2 p-4 border-b border-white/10">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{dev?.name ?? "Device"}</p>
            <p className="text-[11px] text-slate-400 truncate">{dev?.assignedTo || "unassigned"}{dev?.model ? ` · ${dev.model}` : ""}{dev?.android ? ` · Android ${dev.android}` : ""}</p>
            <p className="text-[10px] text-slate-500 mt-0.5">{pending ? "waiting to connect" : dev?.online ? "online" : `last seen ${ago(dev?.lastSeenAt ?? null)}`}</p>
          </div>
          <button aria-label="Close" onClick={onClose} className="p-1 text-slate-400 hover:text-white"><X size={18} /></button>
        </div>

        {pending ? (
          <div className="p-4"><PendingPanel deviceId={deviceId} onChange={onChange} /></div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5 p-3 border-b border-white/10">
              <button onClick={() => cmd(kiosk ? "kiosk_off" : "kiosk_on", kiosk ? "Unlock apps" : "Lock to company apps")} disabled={!!busy} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.05] text-slate-200 hover:bg-white/10 disabled:opacity-40">
                {kiosk ? <LockOpen size={13} /> : <Lock size={13} />}{kiosk ? "Unlock apps" : "Lock to apps"}</button>
              <button onClick={() => cmd("locate", "Locate")} disabled={!!busy} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.05] text-slate-200 hover:bg-white/10 disabled:opacity-40"><MapPin size={13} /> Locate now</button>
              <button onClick={() => cmd("screen", "Screen request")} disabled={!!busy} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.05] text-slate-200 hover:bg-white/10 disabled:opacity-40"><ScreenShare size={13} /> Screenshot</button>
              {superAdmin && <button onClick={() => { if (confirm("Release this phone? It will be unlocked and the agent removed. This cannot be undone from here.")) cmd("release", "Release"); }} disabled={!!busy} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 disabled:opacity-40"><ShieldAlert size={13} /> Release</button>}
            </div>

            <div className="flex gap-1 px-3 pt-2 overflow-x-auto border-b border-white/10">
              {TABS.map((t) => (
                <button key={t.id} onClick={() => setTab(t.id)} className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-medium border-b-2 -mb-px transition-colors ${tab === t.id ? "border-[#c9a84c] text-white" : "border-transparent text-slate-400 hover:text-slate-200"}`}>
                  <t.icon size={13} aria-hidden />{t.label}</button>
              ))}
            </div>

            <DownloadBar deviceId={deviceId} />

            <div className="flex-1 overflow-y-auto p-3">
              {tab === "recording" ? <RecordingList files={files} />
                : events.length === 0 ? <p className="text-xs text-slate-500 text-center mt-8">Nothing here yet.</p>
                : <EventList tab={tab} events={events} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PendingPanel({ deviceId, onChange }: { deviceId: string; onChange: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const regen = async () => { setBusy(true); const r = await regenEnrollCode(deviceId, tok()); setBusy(false); if (r.ok) { setCode(r.code!); onChange(); } };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-300">This phone hasn&apos;t connected yet. On the phone, install the Maxness Device Agent, open it, and enter the enrolment code.</p>
      {code ? <CodeBox code={code} /> : <button onClick={regen} disabled={busy} className="py-2.5 rounded-lg text-sm font-semibold text-black disabled:opacity-40" style={{ background: GOLD }}>{busy ? "…" : "Get a fresh code"}</button>}
    </div>
  );
}

function EventList({ tab, events }: { tab: Tab; events: DeviceEventView[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {events.map((e) => {
        const d = e.data;
        if (tab === "call") {
          const Icon = CALL_ICON[String(d.type)] ?? Phone;
          const dur = Number(d.durationSec ?? 0);
          return <li key={e.id} className="flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
            <Icon size={14} className={String(d.type) === "missed" ? "text-rose-400" : "text-slate-400"} aria-hidden />
            <div className="min-w-0 flex-1"><p className="text-xs text-slate-100 truncate">{String(d.name || d.number || "Unknown")}</p>
              <p className="text-[10px] text-slate-500">{String(d.type)}{dur > 0 ? ` · ${Math.floor(dur / 60)}m ${dur % 60}s` : ""} · {timeFmt(e.at)}</p></div></li>;
        }
        if (tab === "location") {
          return <li key={e.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
            <a href={`https://maps.google.com/?q=${d.lat},${d.lng}`} target="_blank" rel="noreferrer" className="text-xs text-[#c9a84c] hover:underline flex items-center gap-1.5"><MapPin size={12} /> {Number(d.lat).toFixed(5)}, {Number(d.lng).toFixed(5)}</a>
            <p className="text-[10px] text-slate-500 mt-0.5">{d.accuracy != null ? `±${Math.round(Number(d.accuracy))}m · ` : ""}{timeFmt(e.at)}</p></li>;
        }
        if (tab === "health") {
          return <li key={e.id} className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-xs text-slate-200">
            <Activity size={13} className="text-slate-400" aria-hidden /> Battery {d.battery != null ? `${d.battery}%` : "?"}{d.charging ? " (charging)" : ""} · {String(d.network || "?")} <span className="ml-auto text-[10px] text-slate-500">{timeFmt(e.at)}</span></li>;
        }
        if (tab === "alert") {
          return <li key={e.id} className="rounded-lg border border-rose-500/20 bg-rose-500/[0.06] px-3 py-2">
            <p className="text-xs text-rose-300 flex items-center gap-1.5"><ShieldAlert size={12} /> {String(d.type).replace(/_/g, " ")}</p>
            {String(d.detail || "") && <p className="text-[10px] text-slate-400 mt-0.5">{String(d.detail)}</p>}
            <p className="text-[10px] text-slate-500 mt-0.5">{timeFmt(e.at)}</p></li>;
        }
        // notification
        return <li key={e.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
          <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-medium text-[#c9a84c] truncate">{String(d.appName || d.app || "app")}</span><span className="text-[10px] text-slate-500 shrink-0">{timeFmt(e.at)}</span></div>
          {String(d.title || "") && <p className="text-xs text-slate-100 mt-0.5 break-words">{String(d.title)}</p>}
          {String(d.text || "") && <p className="text-[11px] text-slate-400 mt-0.5 break-words line-clamp-4">{String(d.text)}</p>}</li>;
      })}
    </ul>
  );
}

function DownloadBar({ deviceId }: { deviceId: string }) {
  // The export route is admin-session-gated (cookie), so a plain link downloads the CSV in the browser.
  const link = (kind: string) => `/api/devices/export?deviceId=${deviceId}&kind=${kind}`;
  const items: { k: string; label: string }[] = [
    { k: "calls", label: "Calls" }, { k: "whatsapp", label: "WhatsApp" },
    { k: "messages", label: "All messages" }, { k: "locations", label: "Locations" }, { k: "all", label: "Everything" },
  ];
  return (
    <div className="flex items-center gap-1.5 px-3 py-2 border-b border-white/10 overflow-x-auto">
      <span className="text-[10px] text-slate-500 shrink-0 flex items-center gap-1"><Download size={12} aria-hidden /> Export CSV:</span>
      {items.map((i) => (
        <a key={i.k} href={link(i.k)} className="shrink-0 px-2 py-1 rounded-md text-[10px] font-medium bg-white/[0.05] text-slate-300 hover:bg-white/10 hover:text-white">{i.label}</a>
      ))}
    </div>
  );
}

function RecordingList({ files }: { files: DeviceFileView[] }) {
  if (files.length === 0) return <p className="text-xs text-slate-500 text-center mt-8">No call recordings yet. The agent uploads the phone&apos;s own recorder files; turn on auto call recording on the phone.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {files.map((f) => (
        <li key={f.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <p className="text-[11px] text-slate-300 truncate">{f.filename || "recording"} · {timeFmt(f.at)}</p>
            <a href={`/api/devices/file?id=${f.id}&dl=1`} className="shrink-0 text-slate-400 hover:text-white" aria-label="Download recording" title="Download"><Download size={14} /></a>
          </div>
          <audio controls preload="none" className="w-full h-9" src={`/api/devices/file?id=${f.id}`}>Your browser can&apos;t play this file.</audio>
        </li>
      ))}
    </ul>
  );
}
