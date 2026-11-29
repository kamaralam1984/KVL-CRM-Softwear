// "Write an email" links. Opens Gmail's compose window in a new tab instead of `mailto:`, which on
// a Mac launches the Apple Mail app (usually not set up). Pure — safe in client components.

export function composeEmailUrl(p: { to?: string; subject?: string; body?: string }): string {
  const q = new URLSearchParams({ view: "cm", fs: "1" });
  if (p.to) q.set("to", p.to.trim());
  if (p.subject) q.set("su", p.subject);
  if (p.body) q.set("body", p.body);
  return `https://mail.google.com/mail/?${q.toString()}`;
}
