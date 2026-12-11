"use client";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard, Users, Briefcase, CheckSquare, Calendar,
  GitBranch, MessageCircle, Mail, UserCheck, BarChart3, ChevronDown,
  Wallet, Zap, Brain, Settings, ChevronLeft, ChevronRight,
  LogOut, MapPin, Shield, Lock, Crown, Megaphone, Search, Share2, MessagesSquare, Headphones, ShoppingBag, Layout, Target, Gauge, Bot, FileText, Radar, Star,
  GraduationCap, Users2, Webhook, ClipboardList, Video, Inbox, Smartphone,
} from "lucide-react";
import { useState, useEffect } from "react";
import type { PlanFeatureMap, FeatureKey } from "@/lib/superAdmin";
import { loadWhiteLabel, type WhiteLabelConfig } from "@/lib/superAdmin";
import { can, RESOURCES } from "@/lib/security/rbac";

// "settings" is intentionally excluded from the RBAC set here — it's a personal
// account page every logged-in user needs, not an org-admin resource.
const RBAC_GATED = new Set<string>(RESOURCES.filter((r) => r !== "settings"));

const SECTION_TO_FEATURE: Record<string, FeatureKey> = {
  leads: "leads", customers: "customers", deals: "deals",
  pipeline: "pipeline", tasks: "tasks", calendar: "calendar",
  whatsapp: "whatsapp", email: "email", team: "team",
  reports: "reports", finance: "finance", automation: "automation",
  ai: "ai",
};
import { cn } from "@/lib/utils";
import { getUnreadTotal } from "@/lib/actions/comms";
import { getAccessToken } from "@/lib/security/clientSession";

// Grouped by workflow: find leads → sell → talk to customers → market → run the business.
type NavItem = { id: string; label: string; icon: typeof LayoutDashboard };
type NavGroup = { label: string; items: NavItem[] };

const menuSections: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { id: "dashboard", label: "Dashboard",      icon: LayoutDashboard },
      { id: "ai",        label: "Smart Insights", icon: Brain },
      { id: "reports",   label: "Reports",        icon: BarChart3 },
    ],
  },
  {
    label: "Lead Generation",
    items: [
      { id: "bizsearch",   label: "Business Search",      icon: MapPin },
      { id: "opportunity", label: "Lead Finder",          icon: Target },
      { id: "acquisition", label: "Visitor Intelligence", icon: Radar },
      { id: "analyzer",    label: "Site Analyzer",        icon: Gauge },
      { id: "forms",       label: "Forms & Quizzes",      icon: ClipboardList },
      { id: "velorapages", label: "Landing Pages",        icon: Layout },
      { id: "webinars",    label: "Webinars",             icon: Video },
    ],
  },
  {
    label: "Sales",
    items: [
      { id: "leads",          label: "Leads",           icon: Users },
      { id: "pipeline",       label: "Sales Pipeline",  icon: GitBranch },
      { id: "deals",          label: "Deals",           icon: Briefcase },
      { id: "customers",      label: "Customers",       icon: UserCheck },
      { id: "proposals",      label: "Proposals",       icon: FileText },
      { id: "salesassistant", label: "Sales Assistant", icon: Bot },
    ],
  },
  {
    label: "Conversations",
    items: [
      { id: "comms",      label: "Comms Hub",       icon: MessagesSquare },
      { id: "whatsapp",   label: "WhatsApp CRM",    icon: MessageCircle },
      { id: "mail",       label: "Mail",            icon: Inbox },
      { id: "email",      label: "Email Marketing", icon: Mail },
      { id: "helpdesk",   label: "Helpdesk",        icon: Headphones },
    ],
  },
  {
    label: "Marketing",
    items: [
      { id: "marketing",  label: "Marketing Hub", icon: Megaphone },
      { id: "social",     label: "Social Media",  icon: Share2 },
      { id: "seo",        label: "SEO Suite",     icon: Search },
      { id: "reputation", label: "Reputation",    icon: Star },
      { id: "affiliates", label: "Affiliates",    icon: Users2 },
    ],
  },
  {
    label: "Operations",
    items: [
      { id: "tasks",      label: "Tasks",      icon: CheckSquare },
      { id: "calendar",   label: "Calendar",   icon: Calendar },
      { id: "automation", label: "Automation", icon: Zap },
      { id: "team",       label: "Team",       icon: Users },
      { id: "finance",    label: "Finance",    icon: Wallet },
      { id: "commerce",   label: "Commerce",   icon: ShoppingBag },
      { id: "membership", label: "Membership", icon: GraduationCap },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "developers", label: "Developers", icon: Webhook },
      { id: "settings",   label: "Settings",   icon: Settings },
    ],
  },
];

const NAV_COLLAPSED_KEY = "kvl_nav_collapsed_groups";
function loadCollapsedGroups(): string[] {
  try {
    const raw = localStorage.getItem(NAV_COLLAPSED_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const adminSection: NavItem      = { id: "admin",      label: "Admin Panel", icon: Shield };
const devicesSection: NavItem    = { id: "devices",    label: "Devices",     icon: Smartphone };
const superAdminSection: NavItem = { id: "superadmin", label: "Super Admin", icon: Crown  };

interface AuthUser { id: string; name: string; email: string; role: string; avatar: string }

interface SidebarProps {
  activeSection: string;
  onSectionChange: (id: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  user?: AuthUser | null;
  onLogout?: () => void;
  effectiveFeatures?: PlanFeatureMap | null;
  /** Rendered inside the phone drawer: fixed 256px width, no collapse handle. */
  mobile?: boolean;
}

export default function Sidebar({ activeSection, onSectionChange, collapsed, onToggleCollapse, user, onLogout, effectiveFeatures, mobile }: SidebarProps) {
  const isSuperAdmin = user?.role === "Super Admin";
  const isAdmin      = user?.role === "Admin" || isSuperAdmin;
  const [wl, setWl]  = useState<WhiteLabelConfig>(loadWhiteLabel);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(loadCollapsedGroups);
  const toggleGroup = (label: string) => {
    setCollapsedGroups((prev) => {
      const next = prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label];
      try { localStorage.setItem(NAV_COLLAPSED_KEY, JSON.stringify(next)); } catch { /* per-device convenience only */ }
      return next;
    });
  };
  const groups: NavGroup[] = [
    ...menuSections,
    ...(isAdmin ? [{ label: "Administration", items: isSuperAdmin ? [adminSection, devicesSection, superAdminSection] : [adminSection, devicesSection] }] : []),
  ];
  // Real unread-message count for the WhatsApp badge (replaces the old hardcoded "3"); refreshed while the tab is visible.
  const [waUnread, setWaUnread] = useState(0);
  useEffect(() => {
    const tick = () => { if (!document.hidden) getUnreadTotal(getAccessToken()).then(setWaUnread).catch(() => {}); };
    const first = setTimeout(tick, 0), t = setInterval(tick, 20_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);

  useEffect(() => {
    const handler = () => setWl(loadWhiteLabel());
    window.addEventListener("whitelabel-updated", handler);
    return () => window.removeEventListener("whitelabel-updated", handler);
  }, []);

  function isLocked(sectionId: string): boolean {
    if (isAdmin) return false;
    const fk = SECTION_TO_FEATURE[sectionId];
    if (!fk || !effectiveFeatures) return false;
    return !effectiveFeatures[fk];
  }

  function isRbacBlocked(sectionId: string): boolean {
    if (!user || !RBAC_GATED.has(sectionId)) return false;
    return !can(user.role, sectionId, "read");
  }
  return (
    <motion.aside
      animate={{ width: collapsed ? 72 : 256 }}
      transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
      className="relative flex-shrink-0 h-full flex flex-col glass border-r z-20 pt-[env(safe-area-inset-top)]"
      style={{ background: "var(--sidebar-bg)", borderColor: "var(--border-col)" }}
    >
      {/* Logo */}
      <div className="flex items-center gap-3 px-4 py-5 border-b border-crm-border">
        <img src="/kvl-icon.png" alt="Maxness" className="w-10 h-10 flex-shrink-0 object-contain" />
        <AnimatePresence>
          {!collapsed && (
            <motion.div initial={{ opacity:0, x:-10 }} animate={{ opacity:1, x:0 }} exit={{ opacity:0, x:-10 }} transition={{ duration:0.15 }} className="overflow-hidden">
              <p className="text-sm font-black gradient-text whitespace-nowrap">{wl.brandName || "Maxness"}</p>
              <p className="text-[10px] text-slate-500 whitespace-nowrap">{wl.tagline || "Premium Sales Suite"}</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Workspace Selector */}
      <AnimatePresence>
        {!collapsed && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="mx-3 my-3 px-3 py-2 rounded-lg bg-white/[0.04] border border-crm-border"
          >
            <div className="flex items-center gap-2">
              <div className="w-5 h-5 rounded flex-shrink-0" style={{ background:"linear-gradient(135deg,#DC143C,#FF1744)" }} />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-slate-200 truncate">{wl.brandName || "Maxness"}</p>
                <p className="text-[10px] text-slate-500">Workspace</p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Navigation */}
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-2">
        {groups.map((section) => {
          const containsActive = section.items.some((it) => it.id === activeSection);
          const open = collapsed || containsActive || !collapsedGroups.includes(section.label);
          return (
            <div key={section.label} className="mb-2">
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => toggleGroup(section.label)}
                  aria-expanded={open}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[10px] font-semibold uppercase tracking-widest text-slate-600 hover:text-slate-400 transition-colors"
                  style={section.label === "Administration" ? { color: "rgba(212,175,55,0.6)" } : undefined}
                >
                  {section.label}
                  <ChevronDown size={11} className={cn("transition-transform", open ? "" : "-rotate-90")} />
                </button>
              )}
              {open && section.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                const blocked = isLocked(item.id) || isRbacBlocked(item.id);
                const unread = item.id === "whatsapp" ? waUnread : 0;
                return (
                  <button
                    key={item.id}
                    onClick={() => onSectionChange(item.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "sidebar-item w-full flex items-center gap-3 px-2.5 py-2 mb-0.5",
                      isActive ? "active" : "",
                      collapsed ? "justify-center" : ""
                    )}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon size={17} className="flex-shrink-0 transition-colors" style={{ color: isActive ? "#D4AF37" : undefined }} />
                    {!collapsed && (
                      <span className={cn("flex-1 text-sm whitespace-nowrap text-left", isActive ? "font-semibold" : "text-slate-400")}>
                        {item.label}
                      </span>
                    )}
                    {!collapsed && unread > 0 && !blocked && (
                      <span aria-label={`${unread} unread`} className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background:"rgba(212,175,55,0.15)", color:"#D4AF37", border:"1px solid rgba(212,175,55,0.3)" }}>
                        {unread > 99 ? "99+" : unread}
                      </span>
                    )}
                    {!collapsed && blocked && (
                      <span title={isRbacBlocked(item.id) ? `Your role (${user?.role}) can't access this` : "Not included in your plan"}>
                        <Lock size={11} className={cn("flex-shrink-0", isRbacBlocked(item.id) ? "text-rose-700" : "text-slate-700")} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* User Profile */}
      <div className="border-t border-crm-border p-3 space-y-1">
        <div className={cn("flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-white/[0.04] transition-colors", collapsed ? "justify-center" : "")}>
          <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background:"linear-gradient(135deg,#006B3C,#00843D)" }}>
            {user?.avatar ?? "U"}
          </div>
          <AnimatePresence>
            {!collapsed && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex-1 min-w-0">
                <p className="text-xs font-medium text-slate-200 truncate">{user?.name ?? "User"}</p>
                <p className="text-[10px] text-slate-500">{user?.role ?? "Member"}</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {onLogout && (
          <button
            onClick={onLogout}
            title={collapsed ? "Sign out" : undefined}
            className={cn(
              "w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-xs text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all",
              collapsed ? "justify-center" : ""
            )}
          >
            <LogOut size={13} className="flex-shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        )}
      </div>

      {/* Collapse Toggle */}
      {!mobile && <button
        onClick={onToggleCollapse}
        className="absolute -right-3 top-20 w-6 h-6 rounded-full glass border flex items-center justify-center hover:border-red-500/40 transition-colors z-30"
        style={{ background: "var(--surface, #0d1424)", borderColor: "var(--border-col)" }}
      >
        {collapsed ? <ChevronRight size={12} className="text-slate-400" /> : <ChevronLeft size={12} className="text-slate-400" />}
      </button>}
    </motion.aside>
  );
}
