// AI writes personalized outreach copy for each lead, tailored per channel.
// Falls back to a clean template if no ANTHROPIC_API_KEY / the call fails.

import Anthropic from "@anthropic-ai/sdk";
import type { ScoredLead } from "../types";
import type { OutreachChannel, OutreachMessage, SenderProfile } from "./types";
import type { BusinessInsight } from "../insights";
import { SITE_CONTACT } from "@/lib/siteContact";

export async function generateMessage(
  lead: ScoredLead,
  channels: OutreachChannel[],
  sender: SenderProfile,
  insight?: BusinessInsight,
): Promise<OutreachMessage> {
  const ai = await tryAi(lead, channels, sender, insight);
  if (ai) return ai;
  return templateMessage(lead, channels, sender, insight);
}

async function tryAi(
  lead: ScoredLead,
  channels: OutreachChannel[],
  sender: SenderProfile,
  insight?: BusinessInsight,
): Promise<OutreachMessage | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try {
    const anthropic = new Anthropic();
    const msg = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 900,
      system:
        "You write short, warm, non-spammy B2B cold outreach. Personalize to the lead's business. No fake claims. Keep email under 90 words, whatsapp/sms under 40 words, always include a soft CTA. Reply ONLY with JSON matching the requested channels: {email:{subject,body},whatsapp:{body},sms:{body},call:{talkingPoints}}. Only include requested keys.",
      messages: [
        {
          role: "user",
          content: `Sender: ${sender.senderName} from ${sender.senderCompany}.
Offer: ${sender.offer}
${sender.calendarLink ? `Booking link: ${sender.calendarLink}` : ""}
Lead: ${lead.company} (${insight?.typeLabel ?? (lead.tags.join(", ") || "business")}), score ${lead.score}.
${insight ? `What we observed (facts only — do not exaggerate): ${insight.needs.join("; ") || "no obvious gaps"}.
Most relevant offers: ${insight.offers.join("; ")}.` : ""}
Contact for replies: ${[SITE_CONTACT.phone && `call/WhatsApp ${SITE_CONTACT.phone}`, SITE_CONTACT.salesEmail].filter(Boolean).join(", ") || "reply to this message"}.
Channels needed: ${channels.join(", ")}.`,
        },
      ],
    });
    const text = msg.content.find((b) => b.type === "text")?.text ?? "";
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    return JSON.parse(json) as OutreachMessage;
  } catch (err) {
    console.error("[outreach] AI message failed, using template:", err);
    return null;
  }
}

/** Free, no-AI messages tailored to the business type and the gaps we actually observed. */
export function templateMessage(
  lead: ScoredLead,
  channels: OutreachChannel[],
  s: SenderProfile,
  insight?: BusinessInsight,
): OutreachMessage {
  // "Ravi, KVL Business Solutions" — or just the company when the name already contains it.
  const who = s.senderName && !s.senderName.toLowerCase().includes(s.senderCompany.toLowerCase()) ? `${s.senderName}, ${s.senderCompany}` : s.senderCompany;
  const reach = [SITE_CONTACT.phone && `Call/WhatsApp: ${SITE_CONTACT.phone}`, SITE_CONTACT.salesEmail && `Email: ${SITE_CONTACT.salesEmail}`].filter(Boolean).join("\n");
  const cta = s.calendarLink ? `Book a free 30-minute consultation: ${s.calendarLink}` : "Can we do a free 30-minute consultation this week?";
  const main = insight?.offers[0] ?? s.offer;
  const extra = insight?.offers.slice(1, 3) ?? [];
  const opener = insight
    ? `I came across ${lead.company} — ${insight.pitch}`
    : `${s.offer} — I think it could help ${lead.company}.`;
  const out: OutreachMessage = {};
  if (channels.includes("email"))
    out.email = {
      subject: insight && !insight.hasWebsite ? `A website for ${lead.company}?` : `Quick idea for ${lead.company}`,
      body: [
        `Namaste ${lead.company} team,`,
        "",
        opener,
        "",
        `We are ${s.senderCompany}, an MSME-registered software & website company in Patna. We can set up: ${main}${extra.length ? `, and also ${extra.join(", ")}` : ""}.`,
        insight && !insight.hasWebsite
          ? "A professional website is typically ready in 7–14 days, at a fixed price agreed upfront, with 1 year of free support."
          : "Fixed price agreed upfront, with training and 1 year of free support.",
        "",
        cta,
        "",
        `Regards,\n${who.replace(", ", "\n")}${reach ? `\n${reach}` : ""}`,
      ].join("\n"),
    };
  if (channels.includes("whatsapp"))
    out.whatsapp = {
      body: `Namaste! ${who} se. ${insight && !insight.hasWebsite ? `${lead.company} ki website nahi dikhi — ` : ""}hum ${main.charAt(0).toLowerCase() + main.slice(1)} banate hain. ${cta} (Reply STOP to opt out)`,
    };
  if (channels.includes("sms"))
    out.sms = { body: `${s.senderCompany}: ${main} for ${lead.company}. ${cta} Reply STOP to opt out.` };
  if (channels.includes("call"))
    out.call = {
      talkingPoints: [
        `Intro: ${who}, Patna.`,
        insight ? `Business: ${insight.typeLabel}. Observed: ${insight.needs.join("; ") || "no obvious gaps"}.` : "",
        `Pitch: ${main}${extra.length ? ` (also: ${extra.join(", ")})` : ""}.`,
        `Ask: how do they get customers today? who handles their website/software?`,
        `Offer: free 30-min consultation; website in 7–14 days; fixed price; 1 year free support.`,
        `Goal: book the free consultation / a visit.`,
      ].filter(Boolean).join("\n"),
    };
  return out;
}
