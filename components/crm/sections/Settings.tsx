"use client";
import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { User, Shield, Palette, Globe, Key, Zap, Database, ChevronRight, ChevronDown, Moon, Sun, ShieldCheck, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import Modal from "@/components/ui/modal";
import { downloadCSV } from "@/lib/export";
import { useTheme } from "@/components/crm/ThemeContext";
import { startTwoFaEnrollment, confirmTwoFaEnrollment } from "@/lib/actions/twofa";
import { getRazorpayConnectUrl, disconnectProvider, getConnectedProviders } from "@/lib/actions/integrations";
import { getSmsTemplates, saveSmsTemplate } from "@/lib/actions/smsTemplates";
import { getAccessToken, getCurrentUserProfile } from "@/lib/security/clientSession";
import { SITE_CONTACT } from "@/lib/siteContact";
import { isAuthEnabled, requestPasswordReset } from "@/lib/auth/client";
import { getWaSetup } from "@/lib/actions/waSetup";

const SMS_TEMPLATE_KEYS: { key: string; label: string }[] = [
  { key: "missed_call_reply", label: "Missed-Call Auto-Reply" },
  { key: "review_request", label: "Review Request" },
  { key: "birthday_wish", label: "Birthday Wish" },
];
type SmsTplForm = { dltEntityId: string; dltTemplateId: string; approved: boolean };

const inputCls = "w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-crm-border text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-blue-500/50 transition-colors";

type ProfileForm = { name: string; email: string; phone: string; role: string };

/** Profile of the signed-in user (phone isn't part of the session, so it starts blank). */
function initialProfile(): ProfileForm {
  return { ...getCurrentUserProfile(), phone: "" };
}

const connectedApps = [
  { name: "WhatsApp", connected: false, color: "#25D366" }, // real status is loaded from WhatsApp Setup below
  { name: "Razorpay", connected: false, color: "#0C2451" },
];

/** ?razorpay= status set by the Razorpay Connect OAuth callback (Settings only renders client-side). */
function readRazorpayParam(): string | null {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("razorpay");
}

export default function Settings() {
  const [profile, setProfile] = useState<ProfileForm>(initialProfile);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<ProfileForm>(initialProfile);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [apps, setApps] = useState(() =>
    readRazorpayParam() === "connected"
      ? connectedApps.map((a) => (a.name === "Razorpay" ? { ...a, connected: true } : a))
      : connectedApps);
  const { darkMode, setDarkMode } = useTheme();
  const [pwOpen, setPwOpen] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwStatus, setPwStatus] = useState<"idle" | "sending" | "sent">("idle");

  // ── DLT Templates (Phase 37 — real, database-backed) ──────────────────────
  const [smsTemplates, setSmsTemplates] = useState<Record<string, SmsTplForm>>(
    Object.fromEntries(SMS_TEMPLATE_KEYS.map((t) => [t.key, { dltEntityId: "", dltTemplateId: "", approved: false }])),
  );
  const [smsSaved, setSmsSaved] = useState<string | null>(null);
  useEffect(() => {
    getSmsTemplates(undefined, getAccessToken()).then((rows) => {
      setSmsTemplates((prev) => {
        const next = { ...prev };
        for (const row of rows) next[row.template_key] = { dltEntityId: row.dlt_entity_id, dltTemplateId: row.dlt_template_id, approved: row.approved };
        return next;
      });
    }).catch(() => {});
  }, []);
  const saveSmsTpl = async (key: string) => {
    const t = smsTemplates[key];
    await saveSmsTemplate({ templateKey: key, dltEntityId: t.dltEntityId, dltTemplateId: t.dltTemplateId, content: "", approved: t.approved }, getAccessToken());
    setSmsSaved(key);
    setTimeout(() => setSmsSaved(null), 2000);
  };

  // ── Two-Factor Authentication (real RFC 6238 TOTP via lib/security/twofa.ts) ──
  const [twoFaEnabled, setTwoFaEnabled] = useState(() => {
    if (typeof window === "undefined") return false;
    try { return localStorage.getItem("kvl_2fa_enabled") === "1"; } catch { return false; }
  });
  const [twoFaSetupOpen, setTwoFaSetupOpen] = useState(false);
  const [twoFaPending, setTwoFaPending] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [twoFaError, setTwoFaError] = useState("");
  const [twoFaBusy, setTwoFaBusy] = useState(false);

  // WhatsApp connection state comes from the real provider config (CRM ▸ WhatsApp Setup / .env), not a hardcoded flag.
  useEffect(() => {
    getWaSetup(getAccessToken()).then((r) => { if (r) setApps((prev) => prev.map((x) => (x.name === "WhatsApp" ? { ...x, connected: r.configured } : x))); }).catch(() => {});
  }, []);

  // ── Razorpay Connect status banner (reflects ?razorpay= from the OAuth callback) ──
  const [razorpayMsg, setRazorpayMsg] = useState<{ ok: boolean; text: string } | null>(() => {
    const status = readRazorpayParam();
    if (!status) return null;
    return status === "connected"
      ? { ok: true, text: "Razorpay connected successfully." }
      : { ok: false, text: `Razorpay connect failed: ${status.replace(/_/g, " ")}` };
  });

  // Strip ?razorpay= once its status has been read into state above.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("razorpay")) return;
    params.delete("razorpay");
    const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
    window.history.replaceState({}, "", next);
  }, []);

  useEffect(() => {
    getConnectedProviders(getAccessToken()).then((providers) => {
      if (providers.includes("razorpay")) {
        setApps((prev) => prev.map((a) => (a.name === "Razorpay" ? { ...a, connected: true } : a)));
      }
    }).catch(() => {});
  }, []);

  const startTwoFa = async () => {
    setTwoFaError("");
    setTwoFaCode("");
    setTwoFaBusy(true);
    const res = await startTwoFaEnrollment(profile.email);
    setTwoFaBusy(false);
    setTwoFaPending(res);
    setTwoFaSetupOpen(true);
  };

  const confirmTwoFa = async () => {
    if (!twoFaPending) return;
    setTwoFaBusy(true);
    const ok = await confirmTwoFaEnrollment(twoFaPending.secret, twoFaCode);
    setTwoFaBusy(false);
    if (!ok) { setTwoFaError("Invalid code. Check your authenticator app and try again."); return; }
    setTwoFaEnabled(true);
    try {
      localStorage.setItem("kvl_2fa_enabled", "1");
      localStorage.setItem("kvl_2fa_secret", twoFaPending.secret);
    } catch { /* ignore */ }
    setTwoFaSetupOpen(false);
    setTwoFaPending(null);
  };

  const disableTwoFa = () => {
    if (!confirm("Disable Two-Factor Authentication? Your account will be less secure.")) return;
    setTwoFaEnabled(false);
    try {
      localStorage.removeItem("kvl_2fa_enabled");
      localStorage.removeItem("kvl_2fa_secret");
    } catch { /* ignore */ }
  };

  const connectRazorpay = async () => {
    setRazorpayMsg(null);
    const res = await getRazorpayConnectUrl(window.location.origin, getAccessToken());
    if (res.error) { setRazorpayMsg({ ok: false, text: res.error }); return; }
    if (!res.configured || !res.url) {
      setRazorpayMsg({ ok: false, text: "Razorpay isn't configured on this server yet (missing RAZORPAY_CLIENT_ID)." });
      return;
    }
    window.location.assign(res.url);
  };


  const saveProfile = () => {
    setProfile(editForm);
    setEditOpen(false);
  };


  // Passwords are changed through the secure emailed reset link (single-use, 1 hour).
  const sendPasswordReset = async () => {
    if (pwStatus === "sending") return;
    if (!isAuthEnabled()) { setPwError("Demo mode has no stored passwords — connect the database to enable real accounts."); return; }
    if (!profile.email) { setPwError("No email on this session — sign out and back in, then try again."); return; }
    setPwError("");
    setPwStatus("sending");
    const r = await requestPasswordReset(profile.email).catch(() => ({ error: "Network error — please try again." }));
    if (r && "error" in r && r.error) { setPwStatus("idle"); setPwError(String(r.error)); return; }
    setPwStatus("sent");
  };

  const exportAllData = () => {
    downloadCSV("account-data-export.csv", [
      { field: "Name", value: profile.name },
      { field: "Email", value: profile.email },
      { field: "Phone", value: profile.phone },
      { field: "Role", value: profile.role },
      ...apps.map((a) => ({ field: `Integration: ${a.name}`, value: a.connected ? "connected" : "disconnected" })),
    ]);
  };


  const toggleApp = (name: string) => {
    if (name === "Razorpay") {
      const app = apps.find((a) => a.name === "Razorpay");
      if (app?.connected) {
        disconnectProvider("razorpay", getAccessToken()).catch(() => {});
        setApps((prev) => prev.map((a) => a.name === "Razorpay" ? { ...a, connected: false } : a));
        setRazorpayMsg({ ok: true, text: "Razorpay disconnected." });
      } else {
        connectRazorpay();
      }
      return;
    }
    // WhatsApp's status comes from its provider config — it's connected/disconnected there, not toggled here.
    if (name === "WhatsApp") {
      setRazorpayMsg({ ok: true, text: "Connect or change WhatsApp under Comms Hub → WhatsApp Setup." });
    }
  };

  const toggle = (key: string) => setExpanded((p) => p === key ? null : key);

  const settingsSections = [
    {
      label: "Account",
      items: [
        {
          icon: User, title: "Profile Settings", desc: "Manage your personal info",
          content: (
            <div className="space-y-2 pt-2 pb-1">
              <div className="grid grid-cols-2 gap-2">
                <div><p className="text-[10px] text-slate-500 mb-1">Name</p><p className="text-xs text-slate-300">{profile.name}</p></div>
                <div><p className="text-[10px] text-slate-500 mb-1">Email</p><p className="text-xs text-slate-300">{profile.email}</p></div>
                <div><p className="text-[10px] text-slate-500 mb-1">Phone</p><p className="text-xs text-slate-300">{profile.phone}</p></div>
                <div><p className="text-[10px] text-slate-500 mb-1">Role</p><p className="text-xs text-slate-300">{profile.role}</p></div>
              </div>
              <button onClick={() => { setEditForm(profile); setEditOpen(true); }} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">Edit Profile →</button>
            </div>
          ),
        },
        {
          icon: Shield, title: "Security", desc: "Password, 2FA, and sessions",
          content: (
            <div className="space-y-2 pt-2 pb-1">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-300">Two-Factor Authentication</p>
                  <p className="text-[10px] text-slate-500">{twoFaEnabled ? "Enabled via Authenticator App" : "Add an extra layer of security to your account"}</p>
                </div>
                <span className={cn("badge border", twoFaEnabled ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-white/[0.05] text-slate-500 border-crm-border")}>
                  {twoFaEnabled ? "Active" : "Inactive"}
                </span>
              </div>
              <button onClick={twoFaEnabled ? disableTwoFa : startTwoFa} disabled={twoFaBusy} className="text-xs text-blue-400 hover:text-blue-300 transition-colors disabled:opacity-50 block">
                {twoFaEnabled ? "Disable 2FA →" : "Enable 2FA →"}
              </button>
              <button onClick={() => { setPwError(""); setPwStatus("idle"); setPwOpen(true); }} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">Change Password →</button>
            </div>
          ),
        },
        {
          icon: Key, title: "API Keys", desc: "Manage API access tokens",
          content: (
            <div className="space-y-2 pt-2 pb-1">
              <p className="text-xs text-slate-400">Create, view and revoke real API keys and webhooks in the <strong className="text-slate-200">Developers</strong> section.</p>
              <p className="text-[10px] text-slate-600">Keys are shown once when created — keep them secure and never share them publicly.</p>
            </div>
          ),
        },
      ],
    },
    {
      label: "Workspace",
      items: [
        {
          icon: Globe, title: "Workspace Settings", desc: "Company info and branding",
          content: (
            <div className="grid grid-cols-2 gap-2 pt-2 pb-1">
              <div><p className="text-[10px] text-slate-500 mb-1">Company</p><p className="text-xs text-slate-300">{SITE_CONTACT.company}</p></div>
              <div><p className="text-[10px] text-slate-500 mb-1">Your role</p><p className="text-xs text-slate-300">{profile.role || "—"}</p></div>
              <p className="col-span-2 text-[10px] text-slate-500">Branding (name, logo, colours) is managed in Super Admin → White Label.</p>
            </div>
          ),
        },
        {
          icon: Palette, title: "Appearance", desc: "Theme, colors, and layout",
          content: (
            <div className="space-y-2 pt-2 pb-1">
              <p className="text-[10px] text-slate-500">Theme</p>
              <div className="flex gap-2">
                <button onClick={() => setDarkMode(true)} className={cn("flex items-center gap-2 px-3 py-2 rounded-xl border text-xs transition-all", darkMode ? "border-blue-500/50 bg-blue-500/10 text-blue-400" : "border-crm-border text-slate-400 hover:bg-white/[0.04]")}>
                  <Moon size={12} /> Dark
                </button>
                <button onClick={() => setDarkMode(false)} className={cn("flex items-center gap-2 px-3 py-2 rounded-xl border text-xs transition-all", !darkMode ? "border-blue-500/50 bg-blue-500/10 text-blue-400" : "border-crm-border text-slate-400 hover:bg-white/[0.04]")}>
                  <Sun size={12} /> Light
                </button>
              </div>
              <p className="text-[10px] text-slate-600">{darkMode ? "Dark mode active" : "Light mode active"}</p>
            </div>
          ),
        },
      ],
    },
    {
      label: "Integrations",
      items: [
        {
          icon: Zap, title: "Integrations", desc: "Connect with third-party tools",
          content: (
            <div className="grid grid-cols-2 gap-2 pt-2 pb-1">
              {razorpayMsg && (
                <p className={cn("col-span-2 text-[10px]", razorpayMsg.ok ? "text-emerald-400" : "text-rose-400")}>{razorpayMsg.text}</p>
              )}
              {apps.map((app) => (
                <div key={app.name} className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] border border-crm-border">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-bold text-white" style={{ background: app.color + "40" }}>
                      {app.name[0]}
                    </div>
                    <span className="text-xs text-slate-300">{app.name}</span>
                  </div>
                  <button
                    onClick={() => toggleApp(app.name)}
                    className={cn("text-[10px] font-semibold px-2 py-0.5 rounded-full transition-all", app.connected ? "text-emerald-400 bg-emerald-500/10" : "text-slate-500 hover:text-blue-400")}
                  >
                    {app.connected ? "Connected" : "Connect"}
                  </button>
                </div>
              ))}
            </div>
          ),
        },
        {
          icon: Database, title: "Data & Privacy", desc: "Data retention and export",
          content: (
            <div className="space-y-2 pt-2 pb-1">
              <button onClick={exportAllData} className="text-xs text-blue-400 hover:text-blue-300 transition-colors">Export all data →</button>
              <p className="text-[11px] text-slate-500">To delete your account and its data, ask your workspace administrator — deletion isn&apos;t self-service yet.</p>
            </div>
          ),
        },
      ],
    },
    {
      label: "Communication",
      items: [
        {
          icon: MessageSquare, title: "DLT Templates (SMS — India)", desc: "Register your TRAI DLT-approved SMS templates",
          content: (
            <div className="space-y-3 pt-2 pb-1">
              <p className="text-[10px] text-slate-500">
                India requires SMS content to match a pre-registered, carrier-approved template. Complete DLT
                registration on your telecom&apos;s portal first (PAN/GST/Letter of Authorization) — this is an
                external administrative process, not something this app can do for you. Once you have an approved
                entity ID and template ID, paste them in below so every SMS sent under that template is logged for
                audit trail.
              </p>
              <div className="space-y-2">
                {SMS_TEMPLATE_KEYS.map(({ key, label }) => {
                  const t = smsTemplates[key];
                  return (
                    <div key={key} className="rounded-xl border border-crm-border p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-xs text-slate-300 font-medium">{label}</p>
                        <span className={cn("text-[10px] font-semibold px-2 py-0.5 rounded-full", t.approved ? "bg-emerald-500/10 text-emerald-400" : "bg-white/[0.05] text-slate-500")}>
                          {t.approved ? "Approved" : "Not registered"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input value={t.dltEntityId} onChange={(e) => setSmsTemplates((p) => ({ ...p, [key]: { ...p[key], dltEntityId: e.target.value } }))}
                          placeholder="DLT Entity ID" className={inputCls} />
                        <input value={t.dltTemplateId} onChange={(e) => setSmsTemplates((p) => ({ ...p, [key]: { ...p[key], dltTemplateId: e.target.value } }))}
                          placeholder="DLT Template ID" className={inputCls} />
                      </div>
                      <div className="flex items-center justify-between">
                        <label className="flex items-center gap-2 text-[10px] text-slate-400 cursor-pointer">
                          <input type="checkbox" checked={t.approved} onChange={(e) => setSmsTemplates((p) => ({ ...p, [key]: { ...p[key], approved: e.target.checked } }))} />
                          Mark as approved
                        </label>
                        <button onClick={() => saveSmsTpl(key)} className="text-[10px] font-semibold text-blue-400 hover:text-blue-300 transition-colors">
                          {smsSaved === key ? "Saved ✓" : "Save →"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ),
        },
      ],
    },
    {
      label: "Enterprise",
      items: [
      ],
    },
  ];

  return (
    <>
      <div className="p-5 h-full overflow-y-auto space-y-5">
        {/* Profile Card */}
        <div className="glass-card rounded-2xl border border-crm-border p-5 flex items-center gap-5">
          <div className="w-16 h-16 rounded-2xl gradient-bg flex items-center justify-center text-xl font-bold text-white neon-blue">
            {profile.name.substring(0, 2).toUpperCase()}
          </div>
          <div className="flex-1">
            <h3 className="text-base font-semibold text-slate-100">{profile.name || "Your profile"}</h3>
            <p className="text-xs text-slate-500">{profile.email}</p>
            <div className="flex items-center gap-2 mt-2">
              {profile.role && <span className="badge bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">{profile.role}</span>}
              <span className="badge bg-blue-500/10 text-blue-400 border border-blue-500/20">{SITE_CONTACT.company}</span>
            </div>
          </div>
          <button onClick={() => { setEditForm(profile); setEditOpen(true); }} className="px-4 py-2 rounded-xl gradient-bg text-white text-xs">Edit Profile</button>
        </div>

        {/* Settings Sections */}
        {settingsSections.map((section) => (
          <div key={section.label}>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-widest mb-3">{section.label}</p>
            <div className="space-y-1.5">
              {section.items.map((item, i) => {
                const Icon = item.icon;
                const isOpen = expanded === item.title;
                return (
                  <div key={item.title}>
                    <motion.button
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: i * 0.04 }}
                      onClick={() => toggle(item.title)}
                      className={cn("w-full glass-card rounded-xl border p-3.5 flex items-center gap-3 hover:border-blue-500/30 hover:bg-white/[0.04] transition-all text-left group", isOpen ? "border-blue-500/30 bg-white/[0.04] rounded-b-none" : "border-crm-border")}
                    >
                      <div className={cn("w-9 h-9 rounded-xl border flex items-center justify-center transition-all", isOpen ? "gradient-bg border-transparent" : "bg-white/[0.05] border-crm-border group-hover:gradient-bg group-hover:border-transparent")}>
                        <Icon size={16} className={cn("transition-colors", isOpen ? "text-white" : "text-slate-400 group-hover:text-white")} />
                      </div>
                      <div className="flex-1">
                        <p className="text-sm font-medium text-slate-200">{item.title}</p>
                        <p className="text-xs text-slate-500">{item.desc}</p>
                      </div>
                      {isOpen ? <ChevronDown size={14} className="text-blue-400" /> : <ChevronRight size={14} className="text-slate-600 group-hover:text-slate-400 transition-colors" />}
                    </motion.button>
                    <AnimatePresence>
                      {isOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="glass-card rounded-b-xl border border-t-0 border-blue-500/30 px-4 py-3">
                            {item.content}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Edit Profile Modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Profile">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Full Name</label>
              <input className={inputCls} value={editForm.name} onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))} />
            </div>
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Role</label>
              <input className={inputCls} value={editForm.role} onChange={(e) => setEditForm((p) => ({ ...p, role: e.target.value }))} />
            </div>
          </div>
          <div>
            <label className="text-[11px] text-slate-500 mb-1 block">Email</label>
            <input className={inputCls} type="email" value={editForm.email} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 mb-1 block">Phone</label>
            <input className={inputCls} value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} />
          </div>
          <div className="flex gap-2 pt-2">
            <button onClick={() => setEditOpen(false)} className="flex-1 py-2 rounded-xl border border-crm-border text-xs text-slate-400 hover:bg-white/[0.04] transition-colors">Cancel</button>
            <button onClick={saveProfile} className="flex-1 py-2 rounded-xl gradient-bg text-white text-xs font-medium">Save Changes</button>
          </div>
        </div>
      </Modal>

      {/* Change Password Modal */}
      <Modal open={pwOpen} onClose={() => setPwOpen(false)} title="Change Password">
        <div className="space-y-3">
          {pwStatus === "sent" ? (
            <p className="text-xs text-slate-300" role="status">
              A password reset link has been sent to <strong className="text-white">{profile.email}</strong>. Open it within 1 hour to set your new password.
            </p>
          ) : (
            <p className="text-xs text-slate-400">
              We&apos;ll email a secure, single-use link to <strong className="text-slate-200">{profile.email || "your account email"}</strong> where you can set a new password.
            </p>
          )}
          {pwError && <p className="text-xs text-rose-400" role="alert">{pwError}</p>}
          <div className="flex gap-2 pt-2">
            <button onClick={() => setPwOpen(false)} className="flex-1 py-2 rounded-xl border border-crm-border text-xs text-slate-400 hover:bg-white/[0.04] transition-colors">{pwStatus === "sent" ? "Done" : "Cancel"}</button>
            {pwStatus !== "sent" && (
              <button onClick={sendPasswordReset} disabled={pwStatus === "sending"} className="flex-1 py-2 rounded-xl gradient-bg text-white text-xs font-medium disabled:opacity-60">
                {pwStatus === "sending" ? "Sending…" : "Email Reset Link"}
              </button>
            )}
          </div>
        </div>
      </Modal>

      {/* Enable 2FA Modal */}
      <Modal open={twoFaSetupOpen} onClose={() => { setTwoFaSetupOpen(false); setTwoFaPending(null); }} title="Enable Two-Factor Authentication">
        <div className="space-y-3">
          <p className="text-xs text-slate-400 flex items-start gap-1.5">
            <ShieldCheck size={13} className="text-emerald-400 mt-0.5 flex-shrink-0" />
            Add this key to your authenticator app (Google Authenticator, Authy, 1Password), then enter the 6-digit code it generates.
          </p>
          {twoFaPending && (
            <>
              <div className="px-3 py-2 rounded-xl bg-white/[0.04] border border-crm-border">
                <p className="text-[10px] text-slate-500 mb-1">Manual entry key</p>
                <code className="text-xs text-slate-300 font-mono break-all">{twoFaPending.secret}</code>
              </div>
              <div className="px-3 py-2 rounded-xl bg-white/[0.04] border border-crm-border">
                <p className="text-[10px] text-slate-500 mb-1">Setup URL</p>
                <code className="text-[10px] text-slate-500 font-mono break-all">{twoFaPending.otpauthUrl}</code>
              </div>
            </>
          )}
          <div>
            <label className="text-[11px] text-slate-500 mb-1 block">6-digit code</label>
            <input className={inputCls} value={twoFaCode} onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" />
          </div>
          {twoFaError && <p className="text-xs text-rose-400">{twoFaError}</p>}
          <div className="flex gap-2 pt-2">
            <button onClick={() => { setTwoFaSetupOpen(false); setTwoFaPending(null); }} className="flex-1 py-2 rounded-xl border border-crm-border text-xs text-slate-400 hover:bg-white/[0.04] transition-colors">Cancel</button>
            <button onClick={confirmTwoFa} disabled={twoFaBusy || twoFaCode.length !== 6} className="flex-1 py-2 rounded-xl gradient-bg text-white text-xs font-medium disabled:opacity-50">Verify &amp; Enable</button>
          </div>
        </div>
      </Modal>
    </>
  );
}
