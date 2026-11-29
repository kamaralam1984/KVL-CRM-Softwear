"use server";
// Outreach orchestrator: for each fresh lead, AI writes copy, then every
// enabled channel is attempted. Returns a flat list of per-channel results.

import type { ScoredLead } from "../types";
import { generateMessage } from "./message";
import { sendEmail, sendWhatsapp, sendSms, queueCall } from "./channels";
import type { OutreachConfig, OutreachResult } from "./types";
import type { BusinessInsight } from "../insights";
import { requirePermission } from "@/lib/security/requireAction";

export async function runOutreach(
  leads: ScoredLead[],
  config: OutreachConfig,
  insights?: BusinessInsight[], // same order as `leads`; tailors each message to the business
): Promise<OutreachResult[]> {
  await requirePermission("leads", "create");
  const results: OutreachResult[] = [];
  const waLimit = Math.max(0, config.whatsappLimit ?? DEFAULT_WHATSAPP_LIMIT);
  let waSent = 0;

  for (const [i, lead] of leads.entries()) {
    // Call tasks also carry the pre-written WhatsApp message, so always draft it.
    const draftChannels = config.channels.includes("call") && !config.channels.includes("whatsapp")
      ? [...config.channels, "whatsapp" as const]
      : config.channels;
    const msg = await generateMessage(lead, draftChannels, config.sender, insights?.[i]);

    for (const channel of config.channels) {
      try {
        if (channel === "email") results.push(await sendEmail(lead, msg, config.sender));
        else if (channel === "whatsapp") {
          if (waSent >= waLimit) {
            results.push({ lead: lead.company, channel, status: "skipped", detail: `WhatsApp limit for this run reached (${waLimit}) — use the call task's WhatsApp link`, usedMockProvider: false });
            continue;
          }
          // Space cold messages out like a person would; a burst gets a number flagged/banned.
          if (waSent > 0) await sleep(WHATSAPP_GAP_MS[0] + Math.random() * (WHATSAPP_GAP_MS[1] - WHATSAPP_GAP_MS[0]));
          const r = await sendWhatsapp(lead, msg);
          if (r.status === "sent") waSent++;
          results.push(r);
        }
        else if (channel === "sms") results.push(await sendSms(lead, msg));
        else if (channel === "call") results.push(await queueCall(lead, msg));
      } catch (err) {
        results.push({
          lead: lead.company,
          channel,
          status: "failed",
          detail: err instanceof Error ? err.message : "error",
          usedMockProvider: false,
        });
      }
    }
  }

  return results;
}

export type { OutreachConfig, OutreachResult } from "./types";

const DEFAULT_WHATSAPP_LIMIT = 15;
/** Random pause between automatic WhatsApp messages, in ms. Tests set LEADGEN_WA_GAP_MS=0. */
const WHATSAPP_GAP_MS: [number, number] = process.env.LEADGEN_WA_GAP_MS === "0" ? [0, 0] : [25_000, 60_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
