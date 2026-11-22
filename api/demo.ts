function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

interface ApiRequest {
  method?: string;
  body?: any;
  headers?: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (statusCode: number) => ApiResponse;
  json: (data: any) => void;
  setHeader?: (name: string, value: string) => void;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  // 1. Enforce POST only
  if (req.method !== 'POST') {
    return res.status(405).json({
      error: 'طريقة الطلب غير مسموح بها، يسمح فقط بـ POST',
      errorEn: 'Method not allowed. Only POST is accepted.'
    });
  }

  // 2. Parse body safely
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({
        error: 'صيغة البيانات المرسلة غير صحيحة',
        errorEn: 'Invalid JSON payload format.'
      });
    }
  }

  if (!body || typeof body !== 'object') {
    return res.status(400).json({
      error: 'بيانات الطلب مفقودة',
      errorEn: 'Request body is required.'
    });
  }

  const { name, email, institution, role, country, notes } = body;

  // 3. Strict Input Validation & Length Bounds
  if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    return res.status(400).json({
      error: 'الاسم حقل إلزامي ويجب أن يكون بين حرفين و١٠٠ حرف',
      errorEn: 'Full name is required and must be between 2 and 100 characters.'
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || typeof email !== 'string' || !emailRegex.test(email.trim()) || email.trim().length > 150) {
    return res.status(400).json({
      error: 'البريد الإلكتروني غير صحيح',
      errorEn: 'A valid email address is required (maximum 150 characters).'
    });
  }

  if (!institution || typeof institution !== 'string' || institution.trim().length < 2 || institution.trim().length > 150) {
    return res.status(400).json({
      error: 'اسم المؤسسة أو الجهة حقل إلزامي',
      errorEn: 'Institution / Organization name is required (maximum 150 characters).'
    });
  }

  const sanitizedName = name.trim();
  const sanitizedEmail = email.trim();
  const sanitizedInstitution = institution.trim();
  const sanitizedRole = typeof role === 'string' && role.trim().length > 0
    ? role.trim().slice(0, 100)
    : 'إداري / تربوي (غير محدد)';
  const sanitizedCountry = typeof country === 'string' && country.trim().length > 0
    ? country.trim().slice(0, 100)
    : 'غير محدد / Unspecified';
  const sanitizedNotes = typeof notes === 'string' && notes.trim().length > 0
    ? notes.trim().slice(0, 2000)
    : '';

  // 4. Verify Server Environment Configuration
  const resendApiKey = process.env.RESEND_API_KEY;
  const toEmail = process.env.CONTACT_TO_EMAIL;
  const fromEmail = process.env.CONTACT_FROM_EMAIL;

  if (!resendApiKey || !toEmail || !fromEmail) {
    console.error('[Configuration Error]: Resend environment variables are missing on server.');
    return res.status(500).json({
      error: 'إعدادات خدمة البريد غير مكتملة على الخادم، يرجى التواصل عبر البريد مباشرة',
      errorEn: 'Email service configuration is missing on the server. Please contact us directly.'
    });
  }

  // 5. Construct Clean, UTF-8 Structured Email
  const timestamp = new Date().toISOString();
  const emailSubject = `[Demo Request] ${sanitizedInstitution} - ${sanitizedName}`;

  const htmlContent = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(emailSubject)}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #030712; color: #f1f5f9; padding: 24px; margin: 0;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 620px; margin: 0 auto; background-color: #0B132B; border: 1px solid #1e293b; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);">
    <!-- Header -->
    <tr>
      <td style="padding: 24px 32px; background: linear-gradient(135deg, #02050E, #0f172a); border-bottom: 2px solid #38bdf8;">
        <h1 style="margin: 0; font-size: 20px; color: #38bdf8; font-weight: 800; letter-spacing: -0.5px;">Rtiqa | رتقاء</h1>
        <p style="margin: 6px 0 0; font-size: 13px; color: #94a3b8;">إشعار استلام طلب عرض توضيحي لمؤسسة (Institutional Demo Request)</p>
      </td>
    </tr>
    <!-- Content -->
    <tr>
      <td style="padding: 32px;">
        <div style="background-color: #38bdf815; border: 1px solid #38bdf840; padding: 12px 16px; border-radius: 8px; margin-bottom: 24px;">
          <span style="font-size: 12px; font-weight: bold; color: #38bdf8; text-transform: uppercase;">طلب عرض توضيحي (Demo Request)</span>
        </div>

        <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 14px; color: #e2e8f0; line-height: 1.6;">
          <tr>
            <td width="35%" style="color: #94a3b8; font-weight: 600;">الاسم الكريم:</td>
            <td width="65%" style="font-weight: 700; color: #ffffff;">${escapeHtml(sanitizedName)}</td>
          </tr>
          <tr>
            <td style="color: #94a3b8; font-weight: 600;">البريد الإلكتروني:</td>
            <td><a href="mailto:${escapeHtml(sanitizedEmail)}" style="color: #38bdf8; text-decoration: none;">${escapeHtml(sanitizedEmail)}</a></td>
          </tr>
          <tr>
            <td style="color: #94a3b8; font-weight: 600;">اسم المؤسسة / الجهة:</td>
            <td style="font-weight: 700; color: #34d399;">${escapeHtml(sanitizedInstitution)}</td>
          </tr>
          <tr>
            <td style="color: #94a3b8; font-weight: 600;">المنصب / الصفة:</td>
            <td style="color: #ffffff;">${escapeHtml(sanitizedRole)}</td>
          </tr>
          <tr>
            <td style="color: #94a3b8; font-weight: 600;">الدولة / المنطقة:</td>
            <td style="color: #ffffff;">${escapeHtml(sanitizedCountry)}</td>
          </tr>
          <tr>
            <td style="color: #94a3b8; font-weight: 600;">توقيت الإرسال:</td>
            <td style="color: #94a3b8; font-size: 12px;">${escapeHtml(timestamp)} UTC</td>
          </tr>
        </table>

        <div style="margin-top: 24px; padding-top: 20px; border-top: 1px solid #1e293b;">
          <h3 style="margin: 0 0 12px; font-size: 14px; color: #38bdf8; font-weight: 700;">ملاحظات واحتياجات المؤسسة:</h3>
          <div style="background-color: #030712; border: 1px solid #1e293b; padding: 16px; border-radius: 10px; font-size: 14px; color: #f8fafc; line-height: 1.8; white-space: pre-wrap; word-break: break-word;">${escapeHtml(sanitizedNotes || 'لم تُرفق ملاحظات إضافية')}</div>
        </div>

        <div style="margin-top: 24px; padding: 14px; background-color: #0f172a; border-radius: 8px; border: 1px dashed #334155; font-size: 12px; color: #94a3b8;">
          💡 <strong>ملاحظة:</strong> يمكنك الرد مباشرة على هذا البريد الإلكتروني للتواصل مع مقدم الطلب (<a href="mailto:${escapeHtml(sanitizedEmail)}" style="color: #38bdf8;">${escapeHtml(sanitizedEmail)}</a>) عبر خاصية Reply-To.
        </div>
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="padding: 16px 32px; background-color: #02050E; border-top: 1px solid #1e293b; text-align: center; font-size: 11px; color: #64748b;">
        تم الإرسال تلقائياً عبر نظام رتقاء التقني • <a href="https://rtiqa.com" style="color: #10b981; text-decoration: none;">rtiqa.com</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textContent = `[Rtiqa Website - Institutional Demo Request]
--------------------------------------------------
الاسم / Name: ${sanitizedName}
البريد / Email: ${sanitizedEmail}
المؤسسة / Institution: ${sanitizedInstitution}
المنصب / Role: ${sanitizedRole}
الدولة / Country: ${sanitizedCountry}
التاريخ / Timestamp: ${timestamp} UTC

ملاحظات المؤسسة / Notes:
${sanitizedNotes || 'None provided'}
--------------------------------------------------
ملاحظة: يمكنك الرد مباشرة على هذا البريد للرد على المرسل (${sanitizedEmail}).
`;

  // 6. Dispatch to Resend REST API
  try {
    const resendResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: `Rtiqa Website <${fromEmail}>`,
        to: [toEmail],
        reply_to: sanitizedEmail,
        subject: emailSubject,
        html: htmlContent,
        text: textContent
      })
    });

    const resendData = await resendResponse.json().catch(() => null);

    if (!resendResponse.ok) {
      console.error('[Resend Demo Error]:', resendResponse.status, resendData);
      return res.status(502).json({
        error: 'تعذر إرسال طلب العرض التجريبي عبر المزود حالياً، يرجى المحاولة لاحقاً',
        errorEn: 'Failed to deliver demo request via email provider. Please try again later.'
      });
    }

    return res.status(200).json({
      success: true,
      messageEn: 'Demo request received. Our partnerships specialist will arrange a walk-through.',
      messageAr: 'تم استلام طلب العرض التوضيحي. سيتواصل معك أخصائي الشراكات لترتيب جلسة تعريفية.'
    });
  } catch (err) {
    console.error('[Demo Handler Dispatch Exception]:', err instanceof Error ? err.message : 'Unknown');
    return res.status(500).json({
      error: 'حدث خطأ في الاتصال أثناء معالجة الطلب، يرجى المحاولة لاحقاً',
      errorEn: 'An unexpected connection error occurred. Please try again later.'
    });
  }
}
