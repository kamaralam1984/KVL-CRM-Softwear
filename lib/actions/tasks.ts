"use server";
import { getDb } from "@/lib/db";
import { tasks as seedTasks } from "@/lib/data";
import { requirePermission } from "@/lib/security/requireAction";

export type Task = (typeof seedTasks)[number];

export async function getTasks(): Promise<Task[]> {
  await requirePermission("tasks", "read");
  const db = getDb();
  const { data, error } = await db
    .from("tasks")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return seedTasks;
  return (data ?? []) as Task[];
}

export async function createTask(task: Omit<Task, "id">): Promise<Task> {
  await requirePermission("tasks", "create");
  const db = getDb();
  const { data, error } = await db
    .from("tasks")
    .insert(task)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Task;
}

export async function updateTask(id: number, patch: Partial<Task>): Promise<Task> {
  await requirePermission("tasks", "update");
  const db = getDb();
  const { data, error } = await db
    .from("tasks")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as Task;
}

export async function deleteTask(id: number): Promise<void> {
  await requirePermission("tasks", "delete");
  const db = getDb();
  const { error } = await db.from("tasks").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
