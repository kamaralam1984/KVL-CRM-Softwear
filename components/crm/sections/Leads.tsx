"use client";
import { composeEmailUrl } from "@/lib/email/compose";
import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Search, Filter, Plus, MoreHorizontal, Star, Phone, Mail, Brain, Pencil, Trash2, Camera, MessageCircle } from "lucide-react";
import { waChatUrl } from "@/lib/phone/whatsapp";
import { leads as initialLeads } from "@/lib/data";
import { getLeads, createLead, updateLead, deleteLead } from "@/lib/actions/leads";
import { can } from "@/lib/security/rbac";
import { triggerLeadCreated } from "@/lib/automation/engine";
import { fireLeadCreatedGraphs } from "@/lib/actions/graphTriggers";
import { getAccessToken, authHeaders, getCurrentUserProfile } from "@/lib/security/clientSession";
import { cn } from "@/lib/utils";
import Modal from "@/components/ui/modal";

const statusColors = {
  hot: { bg: "bg-rose-500/15", text: "text-rose-400", border: "border-rose-500/20", dot: "bg-rose-500" },
  warm: { bg: "bg-amber-500/15", text: "text-amber-400", border: "border-amber-500/20", dot: "bg-amber-500" },
  cold: { bg: "bg-slate-500/15", text: "text-slate-400", border: "border-slate-500/20", dot: "bg-slate-500" },
};

const stageColors: Record<string, string> = {
  Discovery: "text-cyan-400",
  Qualified: "text-blue-400",
  Proposal: "text-violet-400",
  Negotiation: "text-amber-400",
};

const inputCls = "w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-crm-border text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-blue-500/50 transition-colors";
const selectCls = "w-full px-3 py-2 rounded-xl bg-[#0a1628] border border-crm-border text-xs text-slate-200 outline-none focus:border-blue-500/50 transition-colors";

type LeadForm = { name: string; company: string; email: string; phone: string; value: string; stage: string; status: string };
const emptyForm: LeadForm = { name: "", company: "", email: "", phone: "", value: "", stage: "Discovery", status: "warm" };

export default function Leads() {
  const [leadList, setLeadList] = useState<typeof initialLeads>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [sortByScore, setSortByScore] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<LeadForm>(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);

  // Load from the database on mount — real rows only; an empty account shows
  // an empty state, never the seed data (seed only ever backs a genuine
  // fetch error, inside getLeads() itself).
  useEffect(() => {
    getLeads().then((rows) => setLeadList(rows ?? [])).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const set = (k: keyof LeadForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((p) => ({ ...p, [k]: e.target.value }));

  // Phase 32 — AI Business-Card Scanner. Reads the photo as base64, posts to
  // /api/ai/business-card (real when ANTHROPIC_API_KEY is set), pre-fills the form.
  const [scanning, setScanning] = useState(false);
  const scanCard = (file: File) => {
    setScanning(true);
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.split(",")[1] ?? "";
      try {
        const res = await fetch("/api/ai/business-card", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ image: base64, mediaType: file.type || "image/jpeg" }),
        });
        const data = await res.json();
        if (data.ok && data.card) {
          setForm((p) => ({ ...p, name: data.card.name || p.name, company: data.card.company || p.company, email: data.card.email || p.email, phone: data.card.phone || p.phone }));
        }
      } catch { /* scan is best-effort — leave the form as-is on failure */ }
      setScanning(false);
    };
    reader.readAsDataURL(file);
  };

  const filtered = leadList
    .filter((l) => {
      const matchSearch = l.name.toLowerCase().includes(search.toLowerCase()) || l.company.toLowerCase().includes(search.toLowerCase());
      const matchFilter = filter === "All" || l.status === filter.toLowerCase();
      return matchSearch && matchFilter;
    })
    .sort((a, b) => (sortByScore ? b.score - a.score : 0));

  const addLead = () => {
    if (!form.name.trim() || !form.company.trim()) return;

    if (editingId !== null) {
      const patch = {
        name: form.name,
        company: form.company,
        email: form.email,
        phone: form.phone,
        value: parseInt(form.value) || 0,
        stage: form.stage,
        status: form.status as "hot" | "warm" | "cold",
      };
      setLeadList((prev) => prev.map((l) => (l.id === editingId ? { ...l, ...patch } : l)));
      // Persist to the database when configured; demo mode throws → ignored (optimistic update stays)
      updateLead(editingId, patch).catch(() => {});
      setShowModal(false);
      setForm(emptyForm);
      setEditingId(null);
      return;
    }

    const avatar = form.name.split(" ").map((w) => w[0]).join("").substring(0, 2).toUpperCase();
    const newLead = {
      id: Date.now(),
      name: form.name,
      company: form.company,
      email: form.email,
      phone: form.phone,
      value: parseInt(form.value) || 0,
      stage: form.stage,
      status: form.status as "hot" | "warm" | "cold",
      score: Math.floor(Math.random() * 25) + 60,
      last_contact: "Just now",
      tags: [] as string[],
      avatar,
      owner: "Unassigned",
      source: "",
      campaign: "",
      visitor_id: null as string | null,
    };
    setLeadList((prev) => [...prev, newLead]);
    // Persist to the database when configured; demo mode throws → ignored (optimistic add stays)
    const { id: _id, ...leadData } = newLead;
    createLead(leadData).catch(() => {});
    // Fire the Lead Nurture automation — creates a follow-up task + activity,
    // and logs the run so it shows live on the Automation page.
    // A canvas saved for Lead Nurture replaces the built-in run, and a switched-off workflow runs nothing;
    // otherwise (or if not allowed / offline) the built-in runs.
    fireLeadCreatedGraphs(newLead, getAccessToken())
      .then((skipBuiltin) => { if (!skipBuiltin) triggerLeadCreated(newLead); })
      .catch(() => triggerLeadCreated(newLead));
    setShowModal(false);
    setForm(emptyForm);
  };

  const openEdit = (lead: (typeof leadList)[number]) => {
    setForm({
      name: lead.name,
      company: lead.company,
      email: lead.email,
      phone: lead.phone,
      value: String(lead.value),
      stage: lead.stage,
      status: lead.status,
    });
    setEditingId(lead.id);
    setOpenMenuId(null);
    setShowModal(true);
  };

  // Only Admin / Super Admin may delete (enforced on the server; the button is hidden for others).
  const [canDelete] = useState(() => can(getCurrentUserProfile().role, "leads", "delete"));
  const [deleteError, setDeleteError] = useState("");
  const removeLead = async (id: number) => {
    setOpenMenuId(null);
    const lead = leadList.find((l) => l.id === id);
    if (!window.confirm(`Delete lead "${lead?.name ?? id}"? A copy is kept in the deleted-leads archive.`)) return;
    setDeleteError("");
    try {
      await deleteLead(id);
      setLeadList((prev) => prev.filter((l) => l.id !== id)); // only after the server confirms
    } catch {
      setDeleteError("Couldn't delete this lead — only an Admin can delete leads.");
    }
  };

  return (
    <>
      <div className="p-5 h-full overflow-y-auto space-y-4">
        {deleteError && <p role="alert" className="text-xs text-rose-400 border border-rose-500/30 bg-rose-500/10 rounded-lg px-3 py-2">{deleteError}</p>}
        {/* Stats */}
        <div className="grid grid-cols-4 gap-3">
          {[
            { label: "Total Leads", value: leadList.length.toLocaleString(), color: "text-blue-400" },
            { label: "Hot Leads", value: leadList.filter((l) => l.status === "hot").length, color: "text-rose-400" },
            { label: "Warm Leads", value: leadList.filter((l) => l.status === "warm").length, color: "text-amber-400" },
            { label: "This Week", value: `+${leadList.filter((l) => l.last_contact === "Just now").length + 48}`, color: "text-emerald-400" },
          ].map((s) => (
            <div key={s.label} className="glass-card rounded-xl border border-crm-border p-3 text-center">
              <p className={cn("text-xl font-bold", s.color)}>{s.value}</p>
              <p className="text-[11px] text-slate-500">{s.label}</p>
            </div>
          ))}
        </div>

        {/* Toolbar */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3 h-9 rounded-xl border border-crm-border bg-white/[0.03] flex-1 max-w-xs">
            <Search size={13} className="text-slate-500" />
            <input
              placeholder="Search leads..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-transparent text-xs text-slate-200 placeholder-slate-600 outline-none flex-1"
            />
          </div>
          <div className="flex gap-1">
            {["All", "Hot", "Warm", "Cold"].map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={cn("text-xs px-3 py-1.5 rounded-lg transition-all", filter === f ? "gradient-bg text-white" : "text-slate-400 border border-crm-border hover:bg-white/[0.04]")}
              >
                {f}
              </button>
            ))}
          </div>
          <button
            onClick={() => setSortByScore((s) => !s)}
            className={cn("flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs hover:bg-white/[0.04]", sortByScore ? "border-blue-500/40 text-blue-400" : "border-crm-border text-slate-400")}
          >
            <Filter size={12} /> {sortByScore ? "Score ↓" : "Filter"}
          </button>
          <button
            onClick={() => setShowModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg gradient-bg text-white text-xs ml-auto"
          >
            <Plus size={12} /> Add Lead
          </button>
        </div>

        {/* Suggestion banner — the highest-scoring hot lead from the real list; hidden when there is none */}
        {(() => {
          const top = [...leadList].filter((l) => l.status === "hot").sort((a, b) => b.score - a.score)[0];
          if (!top) return null;
          return (
            <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl border border-violet-500/20 text-xs" style={{ background: "linear-gradient(135deg, rgba(109,40,217,0.12), rgba(59,130,246,0.06))" }}>
              <Brain size={14} className="text-violet-400 flex-shrink-0" />
              <p className="text-slate-300">
                <span className="text-violet-300 font-medium">Top lead:</span> {top.name}{top.company ? ` (${top.company})` : ""} has a score of {top.score}{top.last_contact ? ` — last contact ${top.last_contact}` : ""}. Follow up now.
              </p>
              <button onClick={() => openEdit(top)} className="ml-auto flex-shrink-0 text-blue-400 hover:text-blue-300 font-medium">
                Act
              </button>
            </div>
          );
        })()}

        {/* Leads Grid */}
        {!loading && filtered.length === 0 ? (
          <div className="glass-card rounded-2xl border border-crm-border p-10 text-center">
            <p className="text-sm font-medium text-slate-300">No leads yet</p>
            <p className="text-xs text-slate-500 mt-1">Add your first lead, or connect a lead source, to see it here.</p>
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filtered.map((lead, i) => {
            const sc = statusColors[lead.status as keyof typeof statusColors];
            return (
              <motion.div
                key={lead.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.04 }}
                className="glass-card rounded-2xl border border-crm-border p-4 hover:border-blue-500/30 hover:bg-white/[0.04] transition-all cursor-pointer group"
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl gradient-bg flex items-center justify-center text-xs font-bold text-white flex-shrink-0">
                      {lead.avatar}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-100">{lead.name}</p>
                      <p className="text-xs text-slate-500">{lead.company}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn("badge border", sc.bg, sc.text, sc.border)}>
                      <span className={cn("inline-block w-1.5 h-1.5 rounded-full mr-1", sc.dot)} />
                      {lead.status}
                    </span>
                    <div className="relative">
                      <button
                        onClick={(e) => { e.stopPropagation(); setOpenMenuId((id) => (id === lead.id ? null : lead.id)); }}
                        className="text-slate-600 opacity-0 group-hover:opacity-100 hover:text-slate-300 transition-opacity"
                      >
                        <MoreHorizontal size={14} />
                      </button>
                      {openMenuId === lead.id && (
                        <div className="absolute right-0 top-5 z-10 w-28 rounded-lg border border-crm-border bg-[#0a1628] shadow-lg overflow-hidden">
                          <button
                            onClick={(e) => { e.stopPropagation(); openEdit(lead); }}
                            className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/[0.06]"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          {canDelete && (
                            <button
                              onClick={(e) => { e.stopPropagation(); removeLead(lead.id); }}
                              className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-rose-400 hover:bg-white/[0.06]"
                            >
                              <Trash2 size={11} /> Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between mb-3">
                  <div>
                    <p className="text-xs text-slate-500">Potential Value</p>
                    <p className="text-sm font-bold text-slate-100">${lead.value.toLocaleString()}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-500">Stage</p>
                    <p className={cn("text-xs font-semibold", stageColors[lead.stage] || "text-slate-300")}>{lead.stage}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-500">Last Contact</p>
                    <p className="text-xs text-slate-300">{lead.last_contact}</p>
                  </div>
                </div>

                <div className="mb-3">
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <Star size={11} className="text-amber-400" /> Lead Score
                    </div>
                    <span className="text-xs font-bold" style={{ color: lead.score >= 85 ? "#f43f5e" : lead.score >= 70 ? "#f59e0b" : "#94a3b8" }}>
                      {lead.score}/100
                    </span>
                  </div>
                  <div className="h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${lead.score}%` }}
                      transition={{ delay: i * 0.04 + 0.2, duration: 0.6 }}
                      className="h-full rounded-full"
                      style={{ background: lead.score >= 85 ? "#f43f5e" : lead.score >= 70 ? "#f59e0b" : "#64748b" }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {lead.tags.map((tag) => (
                    <span key={tag} className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.06] border border-crm-border text-slate-500">{tag}</span>
                  ))}
                  {lead.source && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400">
                      {lead.source}{lead.campaign ? ` · ${lead.campaign}` : ""}
                    </span>
                  )}
                  <div className="ml-auto flex gap-1.5">
                    {lead.phone && (
                      <a
                        href={`tel:${lead.phone.replace(/[^0-9+]/g, "")}`}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Call ${lead.name || lead.company} from your phone`}
                        title="Phone call (from your mobile)"
                        className="w-9 h-9 rounded-xl bg-blue-500/15 border border-blue-500/20 flex items-center justify-center hover:bg-blue-500/25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/50"
                      >
                        <Phone size={13} className="text-blue-400" aria-hidden />
                      </a>
                    )}
                    {lead.phone && waChatUrl(lead.phone) && (
                      <a
                        href={waChatUrl(lead.phone)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Open WhatsApp chat with ${lead.name || lead.company} to message or call`}
                        title="WhatsApp chat / call (from your WhatsApp)"
                        className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/20 flex items-center justify-center hover:bg-emerald-500/25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
                      >
                        <MessageCircle size={13} className="text-emerald-400" aria-hidden />
                      </a>
                    )}
                    {lead.email && (
                      <a
                        href={composeEmailUrl({ to: lead.email })}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Email ${lead.name || lead.company}`}
                        title="Email"
                        className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/20 flex items-center justify-center hover:bg-violet-500/25 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
                      >
                        <Mail size={13} className="text-violet-400" aria-hidden />
                      </a>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
        )}
      </div>

      <Modal
        open={showModal}
        onClose={() => { setShowModal(false); setEditingId(null); setForm(emptyForm); }}
        title={editingId !== null ? "Edit Lead" : "Add New Lead"}
      >
        <div className="space-y-3">
          <label className="flex items-center justify-center gap-1.5 py-2 rounded-xl border border-dashed border-crm-border text-[11px] text-slate-400 hover:bg-white/[0.03] cursor-pointer transition-colors">
            <Camera size={12} /> {scanning ? "Scanning…" : "Scan Business Card"}
            <input
              type="file" accept="image/*" className="hidden" disabled={scanning}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) scanCard(f); e.target.value = ""; }}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Full Name *</label>
              <input className={inputCls} placeholder="John Doe" value={form.name} onChange={set("name")} />
            </div>
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Company *</label>
              <input className={inputCls} placeholder="Acme Corp" value={form.company} onChange={set("company")} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Email</label>
              <input className={inputCls} placeholder="john@acme.com" type="email" value={form.email} onChange={set("email")} />
            </div>
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Phone</label>
              <input className={inputCls} placeholder="+1 555-0000" value={form.phone} onChange={set("phone")} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Value ($)</label>
              <input className={inputCls} placeholder="50000" type="number" value={form.value} onChange={set("value")} />
            </div>
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Stage</label>
              <select className={selectCls} value={form.stage} onChange={set("stage")}>
                {["Discovery", "Qualified", "Proposal", "Negotiation"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-500 mb-1 block">Status</label>
              <select className={selectCls} value={form.status} onChange={set("status")}>
                <option value="hot">Hot</option>
                <option value="warm">Warm</option>
                <option value="cold">Cold</option>
              </select>
            </div>
          </div>
          <div className="flex gap-2 pt-2">
            <button
              onClick={() => { setShowModal(false); setEditingId(null); setForm(emptyForm); }}
              className="flex-1 py-2 rounded-xl border border-crm-border text-xs text-slate-400 hover:bg-white/[0.04] transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={addLead}
              disabled={!form.name.trim() || !form.company.trim()}
              className="flex-1 py-2 rounded-xl gradient-bg text-white text-xs font-medium disabled:opacity-40"
            >
              {editingId !== null ? "Save Changes" : "Add Lead"}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
