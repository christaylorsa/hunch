// Sends the sign-in code. Uses Resend (https://resend.com) when RESEND_API_KEY and MAIL_FROM are set.
// Without them the server runs in demo mode (DEMO_AUTH=1): the code is shown on screen instead.

const KEY = process.env.RESEND_API_KEY ?? '';
const FROM = process.env.MAIL_FROM ?? '';

export const mailLive = !!(KEY && FROM);

export async function sendCode(to: string, code: string): Promise<void> {
  if (!mailLive) throw new Error('Mail is not set up');
  const text = `Your Hunch sign-in code is ${code}\n\nIt works for 10 minutes. If you did not ask for it, ignore this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;color:#141210">
<p>Your Hunch sign-in code:</p>
<p style="font-size:34px;font-weight:800;letter-spacing:6px;margin:12px 0">${code}</p>
<p style="color:#6b645a">It works for 10 minutes. If you did not ask for it, ignore this email.</p></div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject: `${code} is your Hunch code`, text, html }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Mail service said ${res.status}`);
}
