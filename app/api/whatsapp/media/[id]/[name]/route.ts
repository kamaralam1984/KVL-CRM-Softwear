// Same stored attachment as ../route.ts, with the file name in the path (/api/whatsapp/media/<id>/<name>?sig=…).
// Files a team member attaches to a reply use this form: WhatsApp providers take the media type and the
// document name from the URL's last segment (lib/messaging/whatsappProviders.ts mediaKind).

import type { NextRequest } from "next/server";
import { GET as serveMedia } from "../route";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string; name: string }> }) {
  return serveMedia(req, ctx);
}
