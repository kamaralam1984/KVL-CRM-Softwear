import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { NextRequest } from "next/server";
import { buildCrmSnapshot } from "@/lib/ai/context";
import { guardApiRequest } from "@/lib/security/apiGuard";

async function buildSystemPrompt(): Promise<string> {
  const snapshot = await buildCrmSnapshot();
  return `You are an AI CRM assistant for KVl CRM — a sales intelligence platform.

${snapshot}

Rules:
- Be concise and direct. Use bullet points and bold for key numbers.
- Always give a specific next action recommendation.
- Ground every answer in the live snapshot above — never invent numbers not present there.
- If asked something outside CRM scope, gently redirect.`;
}

type ChatMessage = { role: "user" | "assistant"; content: string };

async function streamAnthropic(messages: ChatMessage[], system: string): Promise<ReadableStream> {
  const anthropic = new Anthropic();
  const stream = anthropic.messages.stream({
    model: "claude-sonnet-4-6",
    max_tokens: 800,
    system,
    messages,
  });

  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
      } finally {
        controller.close();
      }
    },
  });
}

async function streamOpenAI(messages: ChatMessage[], system: string): Promise<ReadableStream> {
  const openai = new OpenAI();
  const stream = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 800,
    stream: true,
    messages: [
      { role: "system", content: system },
      ...messages,
    ],
  });

  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          const text = chunk.choices[0]?.delta?.content ?? "";
          if (text) controller.enqueue(encoder.encode(text));
        }
      } finally {
        controller.close();
      }
    },
  });
}

export async function POST(req: NextRequest) {
  // The system prompt carries a live CRM snapshot, so only signed-in users allowed to use
  // AI may call this (it was previously open to anyone — a data leak and an open AI bill).
  const guard = await guardApiRequest(req, { secrets: [], resource: "ai", action: "read" });
  if (!guard.ok) return guard.response;

  let body: { message?: unknown; history?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 4000) : "";
  if (!message) return Response.json({ error: "message is required" }, { status: 400 });
  const history: ChatMessage[] = (Array.isArray(body.history) ? body.history : [])
    .filter((m): m is ChatMessage =>
      !!m && typeof m === "object" &&
      ((m as ChatMessage).role === "user" || (m as ChatMessage).role === "assistant") &&
      typeof (m as ChatMessage).content === "string")
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));

  const messages: ChatMessage[] = [...history, { role: "user", content: message }];

  const system = await buildSystemPrompt();
  const provider = process.env.AI_PROVIDER ?? "anthropic";
  const readable = provider === "openai"
    ? await streamOpenAI(messages, system)
    : await streamAnthropic(messages, system);

  return new Response(readable, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
