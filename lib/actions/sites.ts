"use server";
// Phase 17 — Lead Intelligence & Acquisition Engine, Wave 10 (Multi-Tenant Embed)
// Thin "use server" wrappers around lib/sites/store.ts so the Admin Panel
// (a client component) can call these directly as React Server Actions.

import {
  listSites as storeListSites,
  createSite as storeCreateSite,
  setSiteActive as storeSetSiteActive,
  updateSite as storeUpdateSite,
  deleteSite as storeDeleteSite,
} from "@/lib/sites/store";
import type { Site } from "@/lib/sites/types";
import { requirePermission } from "@/lib/security/requireAction";

export async function listSites(): Promise<Site[]> {
  await requirePermission("settings", "read");
  return storeListSites();
}

export async function createSite(input: { name: string; ownerEmail: string; domains: string[] }): Promise<Site> {
  await requirePermission("settings", "create");
  return storeCreateSite(input);
}

export async function setSiteActive(siteId: string, active: boolean): Promise<void> {
  await requirePermission("settings", "update");
  return storeSetSiteActive(siteId, active);
}

export async function updateSite(
  siteId: string,
  input: { name?: string; ownerEmail?: string; domains?: string[] }
): Promise<Site> {
  await requirePermission("settings", "update");
  return storeUpdateSite(siteId, input);
}

export async function deleteSite(siteId: string): Promise<void> {
  await requirePermission("settings", "delete");
  return storeDeleteSite(siteId);
}
