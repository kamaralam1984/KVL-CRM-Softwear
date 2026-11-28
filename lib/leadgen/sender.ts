// Who outreach comes from — configured per deployment (see .env.example).
import type { SenderProfile } from "./outreach/types";

export function defaultSender(): SenderProfile {
  return {
    senderName: process.env.OUTREACH_SENDER_NAME || "Team",
    senderCompany: process.env.OUTREACH_SENDER_COMPANY || process.env.NEXT_PUBLIC_COMPANY_NAME || "Our team",
    offer: process.env.OUTREACH_OFFER || "Websites and software that help your business win more customers",
    calendarLink: process.env.OUTREACH_CALENDAR_LINK || undefined,
  };
}
