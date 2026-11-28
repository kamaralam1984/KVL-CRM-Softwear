// Record shapes for the CRM's core entities, plus the empty fallbacks used when the
// database is unavailable. These used to hold fabricated sample records (fake leads,
// customers, deals, invoices, team members, chats, chart history); they are intentionally
// empty now so the UI only ever shows real data or an honest empty state.

export type SalesPoint = { month: string; revenue: number; leads: number; deals: number };

export type LeadRecord = {
  id: number; name: string; company: string; email: string; phone: string;
  score: number; status: string; stage: string; value: number; owner: string;
  avatar: string; last_contact: string; tags: string[];
  source: string; campaign: string; visitor_id: string | null;
};

export type CustomerRecord = {
  id: number; name: string; contact: string; email: string; phone: string;
  value: number; segment: string; health: number; since: string; status: string;
  avatar: string; nextRenewal: string;
};

export type DealRecord = {
  id: number; name: string; company: string; value: number; probability: number;
  stage: string; owner: string; daysInStage: number; avatar: string;
};

export type TaskRecord = {
  id: number; title: string; priority: string; due: string; assignee: string;
  status: string; tags: string[]; company: string;
};

export type TeamMemberRecord = {
  id: number; name: string; role: string; email: string; avatar: string;
  deals: number; revenue: number; target: number; performance: number;
  status: string; joined: string;
};

export type WhatsappConversationRecord = {
  id: number; contact: string; company: string; message: string; time: string;
  unread: number; status: string; avatar: string; contact_phone: string;
};

export type EmailCampaignRecord = {
  id: number; name: string; status: string; sent: number; opened: number;
  clicked: number; bounced: number; openRate: number; clickRate: number; date: string;
};

export type InvoiceRecord = {
  id: string; client: string; amount: number; status: string; date: string; due: string;
};

export type ActivityRecord = {
  id: number; type: string; text: string; time: string; icon: string; color: string;
};

/** Monthly revenue history — real history comes from the database; empty until then. */
export const salesChartData: SalesPoint[] = [];
export const leads: LeadRecord[] = [];
export const customers: CustomerRecord[] = [];
export const deals: DealRecord[] = [];
export const tasks: TaskRecord[] = [];
export const teamMembers: TeamMemberRecord[] = [];
export const whatsappConversations: WhatsappConversationRecord[] = [];
export const emailCampaigns: EmailCampaignRecord[] = [];
export const invoices: InvoiceRecord[] = [];
export const activityFeed: ActivityRecord[] = [];
