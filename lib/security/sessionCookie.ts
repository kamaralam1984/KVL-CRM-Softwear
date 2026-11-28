// Name of the httpOnly cookie that mirrors the signed-in user's session token, so server
// actions can authorize the caller without every call site threading a token through.
// Set/cleared by lib/actions/authSession.ts; read in lib/security/requireAction.ts.
// Server actions are protected against cross-site use by Next.js's Origin/Host check,
// and the cookie is SameSite=Lax + httpOnly, so it isn't readable or sendable cross-site.
export const SESSION_COOKIE = "kvl_session";
