import nodemailer from 'nodemailer';

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export default async function handler(req: any, res: any) {
  // CORS Headers for Vercel Serverless (never pair wildcard '*' with credentials)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'https://biblio.africa,https://www.biblio.africa')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const reqOrigin = req.headers?.origin || '';
  if (allowedOrigins.includes(reqOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { email, phone, storeName, plan, category, volume } = req.body || {};
  const cleanEmail = email ? String(email).trim().toLowerCase() : null;
  const cleanPhone = phone ? String(phone).trim() : null;
  const cleanPlan = plan ? String(plan).toUpperCase() : 'PROFESSIONAL';
  const cleanCategory = category ? String(category) : 'General';
  const cleanVolume = volume ? String(volume) : '50 - 200';

  if (!cleanEmail && !cleanPhone) {
    return res.status(400).json({ error: 'Email or phone required' });
  }

  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const ownerEmail = process.env.OWNER_EMAIL?.trim();
  const safeStoreName = escapeHtml(storeName || 'Merchant');
  const safePlan = escapeHtml(cleanPlan);
  const safeCategory = escapeHtml(cleanCategory);
  const safeVolume = escapeHtml(cleanVolume);
  const safeEmail = cleanEmail ? escapeHtml(cleanEmail) : 'None';
  const safePhone = cleanPhone ? escapeHtml(cleanPhone) : 'Not provided';

  const transporter =
    smtpUser && smtpPass
      ? nodemailer.createTransport({
          host: process.env.SMTP_HOST || 'smtp.gmail.com',
          port: parseInt(process.env.SMTP_PORT || '465', 10),
          secure: true,
          auth: {
            user: smtpUser,
            pass: smtpPass,
          },
        })
      : null;

  const baseOffset = parseInt(process.env.WAITLIST_OFFSET || '0', 10);
  const position = baseOffset > 0 ? (baseOffset + 1) : 1;
  const referralCode = `BIBLIO-${position}`;
  const referralLink = `https://biblio.africa/join?ref=${referralCode}`;

  try {
    const waLink = cleanPhone ? `https://wa.me/${cleanPhone.replace(/\D/g, '')}` : null;

    // 1. Alert Owner in real-time (only if SMTP + OWNER_EMAIL configured)
    if (transporter && ownerEmail && smtpUser) {
      await transporter.sendMail({
        from: `"Biblio Waitlist" <${smtpUser}>`,
        to: ownerEmail,
        subject: `New Biblio Waitlist Signup: ${safeStoreName} [${safePlan} PLAN] (#${position})`,
        html: `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:20px auto;background:#0d0f14;color:#f8fafc;padding:32px;border-radius:20px;border:1px solid #1e293b;">
            <div style="color:#10b981;font-size:12px;font-weight:bold;text-transform:uppercase;margin-bottom:8px;">New Waitlist Signup • ${safePlan} PLAN</div>
            <h2 style="color:#ffffff;margin-top:0;font-size:24px;">${safeStoreName} reserved a spot!</h2>
            <div style="background:#161b22;padding:20px;border-radius:14px;border:1px solid #30363d;margin:20px 0;">
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>Waitlist Position:</strong> <span style="color:#10b981;font-weight:bold;font-size:16px;">#${position}</span></p>
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>Selected Plan:</strong> <span style="color:#10b981;font-weight:bold;">${safePlan} PLAN</span></p>
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>Store Name:</strong> <span style="color:#ffffff;">${safeStoreName}</span></p>
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>Product Category:</strong> <span style="color:#ffffff;">${safeCategory}</span></p>
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>Monthly Volume:</strong> <span style="color:#ffffff;">${safeVolume}</span></p>
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>Email Address:</strong> <span style="color:#38bdf8;">${safeEmail}</span></p>
              <p style="margin:6px 0;font-size:14px;color:#94a3b8;"><strong>WhatsApp Phone:</strong> <span style="color:#ffffff;font-family:monospace;">${safePhone}</span></p>
            </div>
            ${waLink ? `<a href="${waLink}" style="display:inline-block;padding:12px 24px;border-radius:10px;background:#25d366;color:#000000;font-weight:bold;text-decoration:none;font-size:13px;">Chat with Merchant on WhatsApp →</a>` : ''}
          </div>
        `,
      });
    }

    // 2. VIP confirmation pass to subscriber
    if (transporter && smtpUser && cleanEmail && cleanEmail.includes('@')) {
      await transporter.sendMail({
        from: `"Biblio Early Access" <${smtpUser}>`,
        to: cleanEmail,
        subject: `Your Biblio Early Access Pass (#${position}) — ${safePlan} PLAN`,
        html: `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:580px;margin:20px auto;background:#090a0f;color:#e2e8f0;padding:36px;border-radius:24px;border:1px solid rgba(255,255,255,0.1);">
            <div style="text-align:center;margin-bottom:24px;">
              <div style="display:inline-block;padding:6px 16px;border-radius:20px;background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.3);color:#10b981;font-size:12px;font-weight:bold;margin-bottom:12px;">
                ✓ LAGOS BATCH 1 • ${safePlan} PLAN RESERVED
              </div>
              <h1 style="color:#ffffff;font-size:26px;margin:0 0 8px 0;">Welcome to Biblio VIP Early Access</h1>
              <p style="color:#94a3b8;font-size:14px;margin:0;">Your store spot for ${safeStoreName} has been secured.</p>
            </div>
            <div style="background:#13151c;border:1px solid rgba(255,255,255,0.08);border-radius:18px;padding:24px;text-align:center;margin-bottom:24px;">
              <span style="font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.1em;">Your Waitlist Position</span>
              <div style="font-size:42px;font-weight:900;color:#ffffff;margin:8px 0;font-family:monospace;">
                #${position.toLocaleString()}
              </div>
              <div style="font-size:12px;color:#10b981;font-weight:bold;">
                Tier: ${safePlan} Plan • Lagos Batch 1
              </div>
            </div>
            <div style="text-align:center;font-size:11px;color:#64748b;border-top:1px solid rgba(255,255,255,0.06);padding-top:16px;">
              Biblio Technologies • Built for African Commerce • Yaba, Lagos
            </div>
          </div>
        `,
      });
    }

    // 3. Dispatch VIP confirmation SMS via Africa's Talking (only when env vars are set)
    if (cleanPhone && process.env.AT_API_KEY && process.env.AT_USERNAME) {
      try {
        const rawDigits = cleanPhone.replace(/\D/g, '');
        const normalizedPhone = rawDigits.startsWith('234')
          ? `+${rawDigits}`
          : rawDigits.startsWith('0')
          ? `+234${rawDigits.slice(1)}`
          : `+${rawDigits}`;

        const atApiKey = process.env.AT_API_KEY;
        const atUsername = process.env.AT_USERNAME;

        const postBody = new URLSearchParams({
          username: atUsername,
          to: normalizedPhone,
          message: `[Biblio] VIP Early Access Confirmed! Spot #${position} reserved for ${String(storeName || 'your store').slice(0, 60)}. We will notify you once onboarding begins.`,
          enqueue: '1',
        }).toString();

        await fetch('https://api.africastalking.com/version1/messaging', {
          method: 'POST',
          headers: {
            'apiKey': atApiKey,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'application/json',
          },
          body: postBody,
        });
      } catch (smsErr) {
        console.warn('Waitlist SMS dispatch notice:', smsErr);
      }
    }

    return res.status(200).json({
      ok: true,
      position,
      cohort: 'Lagos Early Access Batch 1',
      referralCode,
      referralLink,
      plan: cleanPlan,
      message: `You're #${position.toLocaleString()} on the Biblio early access waitlist for ${cleanPlan} Plan! Check your email for your invitation pass.`,
    });
  } catch (err: any) {
    console.error('Nodemailer error on Vercel:', err);
    return res.status(200).json({
      ok: true,
      position,
      cohort: 'Lagos Early Access Batch 1',
      referralCode,
      referralLink,
      plan: cleanPlan,
      message: `You're #${position.toLocaleString()} on the Biblio early access waitlist for ${cleanPlan} Plan! Check your email for your invitation pass.`,
    });
  }
}
