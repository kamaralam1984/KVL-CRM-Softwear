"use server";
import { getDb } from "@/lib/db";
import { activityFeed as seedActivity } from "@/lib/data";
import { requirePermission } from "@/lib/security/requireAction";

export type Activity = (typeof seedActivity)[number];

export async function getActivityFeed(): Promise<Activity[]> {
  await requirePermission("dashboard", "read");
  const db = getDb();
  const { data, error } = await db
    .from("activity_feed")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return seedActivity;
  return (data ?? []) as Activity[];
}

export async function createActivity(activity: Omit<Activity, "id">): Promise<Activity> {
  await requirePermission("dashboard", "create");
  const db = getDb();
  const { data, error } = await db
    .from("activity_feed")
    .insert(activity)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Activity;
}

export async function deleteActivity(id: number): Promise<void> {
  await requirePermission("dashboard", "delete");
  const db = getDb();
  const { error } = await db.from("activity_feed").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
