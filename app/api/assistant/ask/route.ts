// POST /api/assistant/ask — AI Sales Assistant (Phase 6).
//
// Body:
//   { "question": string, "context"?: { company?: string; services?: string[] } }
// Returns:
//   { "answer": string, "usedAi": boolean }
//
// Auth (lib/security/apiGuard.ts): a matching shared secret, or a signed-in user with permission:
//   header:  Authorization: Bearer <ASSISTANT_API_SECRET | CRON_SECRET>

import { NextRequest, NextResponse } from "next/server";
import { askAssistant, type AssistantContext } from "@/lib/assistant";
import { guardApiRequest } from "@/lib/security/apiGuard";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function checkAuth(req: NextRequest): Promise<NextResponse | null> {
  const g = await guardApiRequest(req, { secrets: ["ASSISTANT_API_SECRET", "CRON_SECRET"], resource: "ai", action: "read" });
  return g.ok ? null : g.response;
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkAuth(req);
  if (unauthorized) return unauthorized;

  let question: string | undefined;
  let context: AssistantContext | undefined;

  try {
    const body = await req.json();
    question = typeof body?.question === "string" ? body.question : undefined;
    context = body?.context && typeof body.context === "object" ? body.context : undefined;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  if (!question || !question.trim()) {
    return NextResponse.json(
      { error: "missing 'question' in request body" },
      { status: 400 },
    );
  }

  try {
    const result = await askAssistant(question, context);
    return NextResponse.json(result);
  } catch (err) {
    // askAssistant never throws, but guard anyway so we always return JSON.
    console.error("[assistant] ask route error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "assistant failed" },
      { status: 500 },
    );
  }
}
