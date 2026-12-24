/** Sends one plain-text email through Resend. Returns quietly when email is not configured. */
export async function sendEmail(to: string, subject: string, text: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  // .test addresses are demo accounts and can never receive mail.
  if (!apiKey || !from || to.toLowerCase().endsWith(".test")) return;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "civicpulse/0.1", // Resend rejects requests without one
    },
    body: JSON.stringify({ from, to, subject, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) console.error("email rejected", response.status, (await response.text()).slice(0, 300));
}

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
