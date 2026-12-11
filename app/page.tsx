"use client";
import { useState, useEffect, useMemo } from "react";
import { useHydrated } from "@/lib/hooks/useHydrated";
import { hydrateActiveFromDb } from "@/lib/automation/store";
import { getAccessToken } from "@/lib/security/clientSession";
import { syncSessionCookie } from "@/lib/actions/authSession";
import { isAuthEnabled } from "@/lib/auth/client";
import { AnimatePresence, motion } from "framer-motion";
import { Globe, AlertTriangle } from "lucide-react";
import MobileNav from "@/components/crm/MobileNav";
import Sidebar from "@/components/crm/Sidebar";
import TopNav from "@/components/crm/TopNav";
import { ThemeProvider, useTheme } from "@/components/crm/ThemeContext";
import AIAssistant from "@/components/crm/AIAssistant";
import InstallPrompt from "@/components/crm/InstallPrompt";
import Auth, { type AuthUser } from "@/components/crm/Auth";
import LandingPage from "@/components/crm/LandingPage";
import CommandPalette from "@/components/crm/CommandPalette";
import { ToastProvider } from "@/components/crm/ToastSystem";
import Dashboard from "@/components/crm/sections/Dashboard";
import Leads from "@/components/crm/sections/Leads";
import Customers from "@/components/crm/sections/Customers";
import Deals from "@/components/crm/sections/Deals";
import Pipeline from "@/components/crm/sections/Pipeline";
import Tasks from "@/components/crm/sections/Tasks";
import Calendar from "@/components/crm/sections/Calendar";
import WhatsApp from "@/components/crm/sections/WhatsApp";
import Email from "@/components/crm/sections/Email";
import Team from "@/components/crm/sections/Team";
import Reports from "@/components/crm/sections/Reports";
import Finance from "@/components/crm/sections/Finance";
import Automation from "@/components/crm/sections/Automation";
import AIInsights from "@/components/crm/sections/AIInsights";
import Settings from "@/components/crm/sections/Settings";
import Marketing from "@/components/crm/sections/Marketing";
import Social from "@/components/crm/sections/Social";
import SEO from "@/components/crm/sections/SEO";
import AdminPanel from "@/components/crm/sections/AdminPanel";
import SuperAdminPanel from "@/components/crm/sections/SuperAdminPanel";
import Devices from "@/components/crm/sections/Devices";
import KVlHelpdesk from "@/components/crm/sections/KVlHelpdesk";
import KVlMail from "@/components/crm/sections/KVlMail";
import KVlCommerce from "@/components/crm/sections/KVlCommerce";
import KVlPages from "@/components/crm/sections/KVlPages";
import WebsiteAnalyzer from "@/components/crm/sections/WebsiteAnalyzer";
import OpportunityFinder from "@/components/crm/sections/OpportunityFinder";
import BusinessSearch from "@/components/crm/sections/BusinessSearch";
import SalesAssistant from "@/components/crm/sections/SalesAssistant";
import ProposalGenerator from "@/components/crm/sections/ProposalGenerator";
import AcquisitionOverview from "@/components/crm/sections/AcquisitionOverview";
import Reputation from "@/components/crm/sections/Reputation";
import Membership from "@/components/crm/sections/Membership";
import Affiliates from "@/components/crm/sections/Affiliates";
import Developers from "@/components/crm/sections/Developers";
import Forms from "@/components/crm/sections/Forms";
import Webinars from "@/components/crm/sections/Webinars";
import CommsHub from "@/components/crm/sections/CommsHub";
import PlanGate from "@/components/crm/PlanGate";
import AccessDenied from "@/components/crm/AccessDenied";
import { loadSAConfig, getEffectiveFeatures, type FeatureKey } from "@/lib/superAdmin";
import { can } from "@/lib/security/rbac";

// RBAC is enforced only for these core CRUD resources (mirrors lib/security/rbac.ts's
// RESOURCES). "settings" is deliberately excluded — it's a personal-account page
// (profile/password/2FA) every logged-in user needs, not an org-admin resource, so
// gating it here would regress access rather than fix a gap. "dashboard" is read-
// granted to every role in ROLE_MATRIX, so including it is a harmless no-op.
const RBAC_SECTION_LABELS: Record<string, string> = {
  dashboard: "Dashboard", leads: "Leads", customers: "Customers", deals: "Deals",
  pipeline: "Sales Pipeline", tasks: "Tasks", calendar: "Calendar", whatsapp: "WhatsApp CRM",
  email: "Email Marketing", team: "Team", reports: "Reports", finance: "Finance",
  automation: "Automation", ai: "Smart Insights",
};

const sectionMap: Record<string, React.ComponentType> = {
  dashboard:   Dashboard,
  leads:       Leads,
  customers:   Customers,
  deals:       Deals,
  pipeline:    Pipeline,
  tasks:       Tasks,
  calendar:    Calendar,
  whatsapp:    WhatsApp,
  email:       Email,
  team:        Team,
  reports:     Reports,
  finance:     Finance,
  automation:  Automation,
  ai:          AIInsights,
  marketing:   Marketing,
  social:      Social,
  seo:         SEO,
  analyzer:    WebsiteAnalyzer,
  bizsearch: BusinessSearch,
  opportunity: OpportunityFinder,
  salesassistant: SalesAssistant,
  proposals:   ProposalGenerator,
  acquisition: AcquisitionOverview,
  reputation:  Reputation,
  membership:  Membership,
  affiliates:  Affiliates,
  developers:  Developers,
  forms:       Forms,
  webinars:    Webinars,
  comms:       CommsHub,
  settings:    Settings,
  admin:       AdminPanel,
  superadmin:  SuperAdminPanel,
  devices:     Devices,
  helpdesk:    KVlHelpdesk,
  mail:        KVlMail,
  commerce:    KVlCommerce,
  velorapages: KVlPages,
};

// sections that map directly to a plan feature key
const SECTION_FEATURE_MAP: Record<string, FeatureKey> = {
  leads: "leads", customers: "customers", deals: "deals",
  pipeline: "pipeline", tasks: "tasks", calendar: "calendar",
  whatsapp: "whatsapp", email: "email", team: "team",
  reports: "reports", finance: "finance", automation: "automation",
  ai: "ai", marketing: "email",
};

type AppView = "landing" | "auth" | "app";

export default function CRMApp() {
  return (
    <ThemeProvider>
      <CRMAppInner />
    </ThemeProvider>
  );
}

function CRMAppInner() {
  const hydrated = useHydrated();
  // `undefined` = not changed since page load, so the session saved in localStorage applies.
  const [userState, setUser]                = useState<AuthUser | null | undefined>(undefined);
  const [viewState, setView]                = useState<AppView | null>(null);
  /* Land on Settings after the Razorpay Connect OAuth redirect so the connection banner is visible
     (the dashboard is never server-rendered, so reading the URL here can't cause a hydration mismatch). */
  const [activeSection, setActiveSection]   = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("razorpay") ? "settings" : "dashboard");
  /* Restore session from localStorage once hydrated (theme itself is restored by
     ThemeProvider). Deliberately NOT gated behind a "checked yet?" flag that
     blanks the first render — the landing page renders immediately (real
     server-rendered HTML for SEO/scanners/perceived load), and swaps to the
     dashboard a moment later for an already-logged-in visitor. */
  const savedUser = useMemo<AuthUser | null>(() => {
    if (!hydrated) return null;
    try {
      const saved = localStorage.getItem("crm_user");
      return saved ? (JSON.parse(saved) as AuthUser) : null;
    } catch { return null; }
  }, [hydrated]);
  const user = userState === undefined ? savedUser : userState;
  const view: AppView = viewState ?? (user ? "app" : "landing");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [aiOpen, setAiOpen]                 = useState(false);
  const [drawerOpen, setDrawerOpen]         = useState(false);
  const { darkMode, toggleDark } = useTheme();
  // Workflow on/off lives in the database; refresh this browser's cache once per login so the
  // client-side trigger gates agree with the server and with other devices.
  const userId = user?.id;
  useEffect(() => {
    if (userId) hydrateActiveFromDb(getAccessToken()).catch(() => {});
  }, [userId]);

  // Mirror the session token into the httpOnly cookie server actions authorize with, and
  // hold the dashboard until it's in place so its first data requests aren't rejected.
  const sessionToken = user?.accessToken ?? null;
  const [syncedToken, setSyncedToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!sessionToken) return;
    let alive = true;
    syncSessionCookie(sessionToken)
      .catch(() => true) // network hiccup: don't sign the user out for it
      .then((valid) => {
        if (!alive) return;
        // A saved session the server rejects (expired, or a demo session once a real
        // database is connected) would leave a dashboard whose every request fails.
        if (!valid && isAuthEnabled()) {
          try { localStorage.removeItem("crm_user"); } catch { /* ignore */ }
          setUser(null);
          setView("auth");
        }
        setSyncedToken(sessionToken);
      });
    return () => { alive = false; };
  }, [sessionToken]);
  const sessionReady = !sessionToken || syncedToken === sessionToken;

  // Mirror the theme on <html> so portalled UI (modals, native <select> lists) outside
  // the wrapper div below is themed too.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove(darkMode ? "light" : "dark");
    root.classList.add(darkMode ? "dark" : "light");
  }, [darkMode]);
  const [saConfig, setSaConfig]             = useState(() => loadSAConfig());


  const handleLogout = () => {
    syncSessionCookie(null).catch(() => {});
    localStorage.removeItem("crm_user");
    setUser(null);
    setActiveSection("dashboard");
    setView("landing");
  };

  /* ── Global kill switch: disabling this blocks all logins ── */
  if (!saConfig.globalEnabled && user?.role !== "Super Admin") {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#080c14] text-center px-6">
        <div className="max-w-sm">
          <Globe size={40} className="mx-auto mb-4 text-red-400" />
          <h1 className="text-lg font-black text-white mb-2">Platform Unavailable</h1>
          <p className="text-sm text-slate-500">This platform has been temporarily disabled by the administrator. Please check back later.</p>
        </div>
      </div>
    );
  }

  /* ── Landing Page ── */
  if (view === "landing") {
    return (
      <AnimatePresence mode="wait">
        <motion.div key="landing"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="h-dvh overflow-y-auto"
        >
          <LandingPage onGetStarted={() => setView("auth")} />
        </motion.div>
      </AnimatePresence>
    );
  }

  /* ── Auth Screen ── */
  if (view === "auth" || !user) {
    return (
      <AnimatePresence mode="wait">
        <motion.div key="auth"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="h-dvh overflow-y-auto"
        >
          <Auth onAuth={(u) => { setUser(u); setView("app"); }} onBack={() => setView("landing")} />
        </motion.div>
      </AnimatePresence>
    );
  }

  if (!sessionReady) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#080c14]" role="status" aria-live="polite">
        <div className="w-6 h-6 rounded-full border-2 border-white/20 border-t-[#D4AF37] animate-spin" />
        <span className="sr-only">Loading your workspace…</span>
      </div>
    );
  }

  /* ── Maintenance mode: shows maintenance page to all non-super-admin users ── */
  if (saConfig.maintenanceMode && user?.role !== "Super Admin") {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#080c14] text-center px-6">
        <div className="max-w-sm">
          <AlertTriangle size={40} className="mx-auto mb-4 text-amber-400" />
          <h1 className="text-lg font-black text-white mb-2">Under Maintenance</h1>
          <p className="text-sm text-slate-500">We&apos;re performing scheduled maintenance. Please check back shortly.</p>
        </div>
      </div>
    );
  }

  const Section = sectionMap[activeSection] ?? Dashboard;

  // Plan-based feature gate
  const effectiveFeatures = user ? getEffectiveFeatures(user.id, saConfig) : null;
  const featureKey = SECTION_FEATURE_MAP[activeSection] as FeatureKey | undefined;
  const isPlanLocked =
    featureKey != null &&
    effectiveFeatures != null &&
    !effectiveFeatures[featureKey] &&
    user?.role !== "Super Admin" &&
    user?.role !== "Admin";

  const userPlanId = user ? (saConfig.userPlans[user.id]?.planId ?? "starter") : "starter";

  // Role-based access control — checked before the plan gate so an unauthorized
  // role sees "you don't have permission" rather than an upsell prompt.
  const rbacLabel = RBAC_SECTION_LABELS[activeSection];
  const isAccessDenied = rbacLabel != null && user != null && !can(user.role, activeSection, "read");

  /* ── CRM App ── */
  return (
    <AnimatePresence mode="wait">
      <motion.div key="app"
        initial={{ opacity: 0, scale: 0.99 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
        className={`flex h-dvh w-screen overflow-hidden ${darkMode ? "dark" : "light"}`}
        style={{ background: darkMode ? "#080c14" : "#F8F6F1", transition: "background 0.3s ease" }}
      >
        <div className="hidden md:block h-full flex-shrink-0">
        <Sidebar
          activeSection={activeSection}
          onSectionChange={setActiveSection}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((p) => !p)}
          user={user}
          onLogout={handleLogout}
          effectiveFeatures={effectiveFeatures}
        />
        </div>

        {/* Phone drawer */}
        <AnimatePresence>
          {drawerOpen && (
            <motion.div key="drawer" className="md:hidden fixed inset-0 z-[70] flex" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
              <motion.div className="h-full w-[17rem] max-w-[85vw] shadow-2xl" style={{ background: "var(--bg)" }} initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}>
                <Sidebar mobile activeSection={activeSection} onSectionChange={(id) => { setActiveSection(id); setDrawerOpen(false); }}
                  collapsed={false} onToggleCollapse={() => {}} user={user} onLogout={handleLogout} effectiveFeatures={effectiveFeatures} />
              </motion.div>
              <button aria-label="Close menu" className="flex-1 bg-black/60 backdrop-blur-[2px]" onClick={() => setDrawerOpen(false)} />
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <TopNav
            activeSection={activeSection}
            onToggleAI={() => setAiOpen((p) => !p)}
            darkMode={darkMode}
            onToggleDark={toggleDark}
            user={user}
            onLogout={handleLogout}
            onMenu={() => setDrawerOpen(true)}
          />

          <main className="flex-1 overflow-hidden relative">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeSection}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
                className="absolute inset-0 overflow-y-auto"
              >
                {isAccessDenied ? (
                  <AccessDenied section={rbacLabel} role={user?.role ?? "Unknown"} />
                ) : isPlanLocked && featureKey ? (
                  <PlanGate
                    feature={featureKey}
                    currentPlan={userPlanId}
                    planMatrix={saConfig.planMatrix}
                    onUpgrade={() => setActiveSection("settings")}
                  />
                ) : (
                  <Section />
                )}
              </motion.div>
            </AnimatePresence>
          </main>
          <MobileNav activeSection={activeSection} onSectionChange={setActiveSection} onMore={() => setDrawerOpen(true)} />
        </div>

        <AIAssistant open={aiOpen} onClose={() => setAiOpen(false)} />
        <CommandPalette onNavigate={setActiveSection} onOpenAI={() => setAiOpen(true)} />
        <InstallPrompt />
      </motion.div>
    </AnimatePresence>
  );
}
