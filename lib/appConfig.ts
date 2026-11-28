export type AppMode = "saas" | "standalone";

export interface AppConfig {
  mode: AppMode;
  companyName: string;
  maxUsers: number | null;
  trialDays: number;
  features: {
    whatsapp: boolean;
    emailMarketing: boolean;
    ai: boolean;
    finance: boolean;
    automation: boolean;
    pipeline: boolean;
    reports: boolean;
  };
  saas: {
    plans: SaasPlan[];
    stripeEnabled: boolean;
    trialEnabled: boolean;
  };
  standalone: {
    licenseKey: string;
    licenseType: "perpetual" | "annual";
    licenseExpiry: string | null;
  };
  updatedAt: string;
}

export interface SaasPlan {
  id: string;
  name: string;
  price: number;
  annualPrice: number;
  maxUsers: number | null;
  maxContacts: number | null;
  features: string[];
  highlighted: boolean;
  active: boolean;
}

export const DEFAULT_CONFIG: AppConfig = {
  mode: "saas",
  companyName: "AI CRM Pro",
  maxUsers: null,
  trialDays: 14,
  features: {
    whatsapp: true,
    emailMarketing: true,
    ai: true,
    finance: true,
    automation: true,
    pipeline: true,
    reports: true,
  },
  saas: {
    plans: [
      {
        id: "starter", name: "Starter", price: 29, annualPrice: 20,
        maxUsers: 5, maxContacts: 1000,
        features: ["5 Users", "1K Contacts", "Pipeline", "Basic Reports", "Email Support"],
        highlighted: false, active: true,
      },
      {
        id: "growth", name: "Growth", price: 79, annualPrice: 55,
        maxUsers: 25, maxContacts: 25000,
        features: ["25 Users", "25K Contacts", "WhatsApp CRM", "AI Insights", "Automation", "Finance", "Priority Support"],
        highlighted: true, active: true,
      },
      {
        id: "enterprise", name: "Enterprise", price: 199, annualPrice: 139,
        maxUsers: null, maxContacts: null,
        features: ["Unlimited Users", "Unlimited Contacts", "Custom Workflows", "Dedicated AI", "White-label", "24/7 Support"],
        highlighted: false, active: true,
      },
    ],
    stripeEnabled: false,
    trialEnabled: true,
  },
  standalone: {
    licenseKey: "FWAI-ENT-2025-XXXX",
    licenseType: "perpetual",
    licenseExpiry: null,
  },
  updatedAt: new Date().toISOString(),
};

/* ── Managed Users ── */
export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar: string;
  password: string;
  status: "active" | "inactive";
  createdAt: string;
  lastLogin: string | null;
  planId?: string;
}

const USERS_KEY = "crm_managed_users";

const DEFAULT_USERS: ManagedUser[] = [];

export function loadUsers(): ManagedUser[] {
  if (typeof window === "undefined") return DEFAULT_USERS;
  try {
    const raw = localStorage.getItem(USERS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return DEFAULT_USERS;
}

export function saveUsers(users: ManagedUser[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

/* ── Role Permissions ── */
export const ALL_SECTIONS = [
  "dashboard","leads","customers","deals","pipeline","tasks",
  "calendar","whatsapp","email","team","reports","finance",
  "automation","ai","settings",
] as const;

export type SectionId = typeof ALL_SECTIONS[number];

export type RolePermissions = Record<string, Record<string, boolean>>;

const DEFAULT_PERMISSIONS: RolePermissions = {
  "Super Admin": Object.fromEntries(ALL_SECTIONS.map(s => [s, true])),
  Admin:         Object.fromEntries(ALL_SECTIONS.map(s => [s, true])),
  Manager:     Object.fromEntries(ALL_SECTIONS.map(s => [s, !["settings"].includes(s)])),
  "Senior AE": Object.fromEntries(ALL_SECTIONS.map(s => [s, ["dashboard","leads","customers","deals","pipeline","tasks","calendar","whatsapp","email","reports"].includes(s)])),
  "Sales Rep": Object.fromEntries(ALL_SECTIONS.map(s => [s, ["dashboard","leads","deals","pipeline","tasks","calendar"].includes(s)])),
  Marketing:   Object.fromEntries(ALL_SECTIONS.map(s => [s, ["dashboard","leads","customers","email","automation","reports"].includes(s)])),
  Finance:     Object.fromEntries(ALL_SECTIONS.map(s => [s, ["dashboard","finance","reports"].includes(s)])),
  Support:     Object.fromEntries(ALL_SECTIONS.map(s => [s, ["dashboard","customers","tasks","calendar","whatsapp"].includes(s)])),
  Viewer:      Object.fromEntries(ALL_SECTIONS.map(s => [s, ["dashboard","reports"].includes(s)])),
};

const PERMS_KEY = "crm_role_permissions";

export function loadPermissions(): RolePermissions {
  if (typeof window === "undefined") return DEFAULT_PERMISSIONS;
  try {
    const raw = localStorage.getItem(PERMS_KEY);
    if (raw) return { ...DEFAULT_PERMISSIONS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return DEFAULT_PERMISSIONS;
}

export function savePermissions(p: RolePermissions): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(PERMS_KEY, JSON.stringify(p));
}

export function resetPermissions(): RolePermissions {
  if (typeof window !== "undefined") localStorage.removeItem(PERMS_KEY);
  return { ...DEFAULT_PERMISSIONS };
}

/* ── Activity Log ── */
export interface ActivityEntry {
  id: string;
  userName: string;
  userRole: string;
  action: string;
  section: string;
  detail: string;
  timestamp: string;
  type: "login" | "logout" | "create" | "update" | "delete" | "view" | "export" | "system";
}

const LOG_KEY = "crm_activity_log";

// Starts empty: the log only shows actions that really happened in this browser.
const DEMO_LOGS: ActivityEntry[] = [];

export function loadLogs(): ActivityEntry[] {
  if (typeof window === "undefined") return DEMO_LOGS;
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return DEMO_LOGS;
}

export function appendLog(entry: Omit<ActivityEntry, "id">): void {
  if (typeof window === "undefined") return;
  const logs = loadLogs();
  logs.unshift({ ...entry, id: Date.now().toString() });
  localStorage.setItem(LOG_KEY, JSON.stringify(logs.slice(0, 500)));
}

export function clearLogs(): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(LOG_KEY, JSON.stringify([]));
}

const CONFIG_KEY = "crm_app_config";

export function loadConfig(): AppConfig {
  if (typeof window === "undefined") return DEFAULT_CONFIG;
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return DEFAULT_CONFIG;
}

export function saveConfig(config: AppConfig): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ ...config, updatedAt: new Date().toISOString() }));
}

export function resetConfig(): AppConfig {
  if (typeof window !== "undefined") localStorage.removeItem(CONFIG_KEY);
  return { ...DEFAULT_CONFIG, updatedAt: new Date().toISOString() };
}
