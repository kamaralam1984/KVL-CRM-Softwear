"use server";
import { getDb } from "@/lib/db";
import { leads as seedLeads } from "@/lib/data";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatch";
import { enrollLead, endFollowUp } from "@/lib/followup/engine";
import { requirePermission, currentSession } from "@/lib/security/requireAction";

export type Lead = (typeof seedLeads)[number];

export async function getLeads(): Promise<Lead[]> {
  await requirePermission("leads", "read");
  const db = getDb();
  const { data, error } = await db
    .from("leads")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return seedLeads;
  return (data ?? []) as Lead[];
}

// Wave 10 — `site_id` isn't part of the base `Lead` type (derived from
// lib/data.ts's seed shape, which predates multi-tenancy); accepted here as
// an extra optional field so resolveIdentity() can tag tracking-originated
// leads without widening every other Lead consumer. Omitted = DB default
// ('kvl-default'), so manually-created leads from the core CRM UI need no changes.
export async function createLead(lead: Omit<Lead, "id"> & { site_id?: string }): Promise<Lead> {
  await requirePermission("leads", "create");
  const db = getDb();
  const { data, error } = await db
    .from("leads")
    .insert(lead)
    .select()
    .single();
  if (error) throw new Error(error.message);
  dispatchWebhookEvent("lead.created", data as Record<string, unknown>).catch(() => {});
  // Follow-up Engine: every new lead enters the 90-day sequence (never throws).
  await enrollLead((data as { id: number }).id);
  return data as Lead;
}

export async function updateLead(id: number, patch: Partial<Lead>): Promise<Lead> {
  await requirePermission("leads", "update");
  const db = getDb();
  const { data, error } = await db
    .from("leads")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  // Deal closed → client has paid / committed: stop chasing.
  if (patch.stage === "Closed") await endFollowUp(id, "won", "Lead moved to Closed");
  return data as Lead;
}

// Only Admin / Super Admin hold leads:delete (lib/security/rbac.ts). The full lead is
// archived to `deleted_leads` (with who + when) before removal, so details are never lost.
export async function deleteLead(id: number): Promise<void> {
  await requirePermission("leads", "delete");
  const session = await currentSession();
  const db = getDb();
  const { data: row, error: readErr } = await db.from("leads").select("*").eq("id", id).maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!row) return;
  const { error: archiveErr } = await db.from("deleted_leads").insert({
    lead_id: id,
    data: row,
    deleted_by: session ? `${session.userId} (${session.role})` : "system",
  });
  if (archiveErr) throw new Error(`Lead not deleted — could not archive it first: ${archiveErr.message}`);
  const { error } = await db.from("leads").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
