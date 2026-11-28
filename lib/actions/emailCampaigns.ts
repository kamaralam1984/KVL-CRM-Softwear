"use server";
import { getDb } from "@/lib/db";
import { emailCampaigns as seedCampaigns } from "@/lib/data";
import { requirePermission } from "@/lib/security/requireAction";

export type EmailCampaign = (typeof seedCampaigns)[number];

export async function getEmailCampaigns(): Promise<EmailCampaign[]> {
  await requirePermission("email", "read");
  const db = getDb();
  const { data, error } = await db
    .from("email_campaigns")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return seedCampaigns;
  return (data ?? []) as EmailCampaign[];
}

export async function createEmailCampaign(campaign: Omit<EmailCampaign, "id">): Promise<EmailCampaign> {
  await requirePermission("email", "create");
  const db = getDb();
  const { data, error } = await db
    .from("email_campaigns")
    .insert(campaign)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as EmailCampaign;
}

export async function updateEmailCampaign(id: number, patch: Partial<EmailCampaign>): Promise<EmailCampaign> {
  await requirePermission("email", "update");
  const db = getDb();
  const { data, error } = await db
    .from("email_campaigns")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as EmailCampaign;
}

export async function deleteEmailCampaign(id: number): Promise<void> {
  await requirePermission("email", "delete");
  const db = getDb();
  const { error } = await db.from("email_campaigns").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
