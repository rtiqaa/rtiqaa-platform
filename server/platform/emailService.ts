import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

function escapeHtmlText(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]!));
}

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
}

export interface PasswordResetEmailParams {
  to: string;
  recipientName?: string;
  resetToken: string;
  tenantSlug?: string;
  orgName?: string;
}

export interface AccountSetupEmailParams {
  to: string;
  recipientName?: string;
  setupToken: string;
  tenantSlug?: string;
  orgName?: string;
}

export interface SchoolInvitationEmailParams {
  to: string;
  recipientName?: string;
  inviteCode: string;
  role: string;
  orgName?: string;
}

export interface EmailVerificationParams {
  to: string;
  recipientName?: string;
  verificationToken: string;
  orgName?: string;
}

class TransactionalEmailService {
  private transporter: Transporter | null = null;
  private isConfigured: boolean = false;
  private defaultFrom: string = 'Rtiqa Platform <no-reply@rtiqa.com>';

  constructor() {
    this.initialize();
  }

  private initialize() {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = process.env.SMTP_FROM;

    if (from) {
      this.defaultFrom = from;
    }

    if (host && user && pass) {
      try {
        this.transporter = nodemailer.createTransport({
          host,
          port,
          secure,
          auth: {
            user,
            pass,
          },
          tls: {
            rejectUnauthorized: process.env.NODE_ENV === 'production',
          },
        });
        this.isConfigured = true;
      } catch (err: any) {
        console.error('[EmailService] Failed to initialize SMTP transporter:', err?.message || err);
        this.transporter = null;
        this.isConfigured = false;
      }
    } else {
      this.isConfigured = false;
    }
  }

  public isReady(): boolean {
    return (this.isConfigured && this.transporter !== null)
      || Boolean(process.env.RESEND_API_KEY?.trim()
        && (process.env.RESEND_FROM_EMAIL?.trim() || process.env.CONTACT_FROM_EMAIL?.trim()));
  }

  public async sendMail(options: EmailOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const fromAddress = options.from || this.defaultFrom;

    if (!this.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        return { success: false, error: 'SMTP_NOT_CONFIGURED' };
      }
      // In development or when SMTP is not provisioned, log safe notice without leaking secrets
      if (process.env.NODE_ENV !== 'production') {
        console.log(`[EmailService:Dev] Simulated email to: ${options.to} | Subject: "${options.subject}"`);
      }
      return { success: true, messageId: `simulated-${Date.now()}` };
    }

    // Preserve explicit SMTP configuration. Otherwise reuse the same server-only
    // Resend integration and sender already used by the marketing contact forms.
    if (!this.isConfigured || !this.transporter) {
      const apiKey = process.env.RESEND_API_KEY?.trim();
      const sender = process.env.RESEND_FROM_EMAIL?.trim() || process.env.CONTACT_FROM_EMAIL?.trim();
      if (!apiKey || !sender) return { success: false, error: 'SMTP_NOT_CONFIGURED' };
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            from: options.from || sender,
            to: [options.to],
            subject: options.subject,
            html: options.html,
            text: options.text || options.html.replace(/<[^>]*>?/gm, ''),
          }),
        });
        if (!response.ok) return { success: false, error: 'RESEND_SEND_FAILED' };
        const result = await response.json().catch(() => null);
        if (!result || typeof result.id !== 'string' || !result.id.trim()) {
          return { success: false, error: 'RESEND_SEND_FAILED' };
        }
        return { success: true, messageId: result.id };
      } catch {
        // Provider errors can echo the API key, recipient or credential URL.
        // Never log them or expose them in the caller's response.
        return { success: false, error: 'RESEND_SEND_FAILED' };
      }
    }

    try {
      const info = await this.transporter!.sendMail({
        from: fromAddress,
        to: options.to,
        subject: options.subject,
        text: options.text || options.html.replace(/<[^>]*>?/gm, ''),
        html: options.html,
      });

      return { success: true, messageId: info.messageId };
    } catch {
      console.error('[EmailService] SMTP delivery failed');
      return { success: false, error: 'SMTP_SEND_FAILED' };
    }
  }

  /**
   * Deliver the email ownership challenge to the account's stored address.
   * The GET link opens an explicit confirmation screen: link scanners must
   * never consume the one-time token merely by visiting the URL.
   */
  public sendEmailVerificationEmail(
    params: EmailVerificationParams,
  ): Promise<{ success: boolean; error?: string }> {
    let verificationUrl: string;
    try {
      const origin = new URL(process.env.APP_URL || 'http://localhost:3000');
      if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
        || (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:')) {
        return Promise.resolve({ success: false, error: 'INVALID_APP_URL' });
      }
      const destination = new URL('/platform/verify-email', origin);
      destination.searchParams.set('token', params.verificationToken);
      verificationUrl = destination.toString();
    } catch {
      return Promise.resolve({ success: false, error: 'INVALID_APP_URL' });
    }

    const subject = 'تأكيد البريد الإلكتروني - رتقاء | Verify your email';
    return this.sendMail({
      to: params.to,
      subject,
      html: `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="font-family:Arial,sans-serif;background:#060b18;color:#e2e8f0;padding:24px"><main style="max-width:520px;margin:auto;padding:24px;background:#0f172a;border-radius:18px"><h1>تأكيد البريد الإلكتروني في رتقاء</h1><p>اضغط على الرابط لتأكيد أنك مالك البريد المرتبط بحسابك. صلاحية الرابط 24 ساعة.</p><p><a href="${verificationUrl}" style="color:#10b981;font-weight:bold">فتح صفحة تأكيد البريد</a></p><p>إذا لم تطلب هذا الإجراء، تجاهل الرسالة. لا تشارك الرابط مع أي شخص.</p><hr><p lang="en" dir="ltr">Verify the email address of your Rtiqa account. This link expires in 24 hours. If you did not request it, ignore this email.</p></main></body></html>`,
      text: `تأكيد البريد الإلكتروني في رتقاء / Verify your Rtiqa email\n\n${verificationUrl}\n\nالرابط صالح لمدة 24 ساعة. لا تشاركه مع أحد. / Expires in 24 hours. Do not share it.`,
    });
  }

  /**
   * Sends a localized password reset instructions email.
   */
  public async sendPasswordResetEmail(params: PasswordResetEmailParams): Promise<{ success: boolean; error?: string }> {
    const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const resetUrl = `${appUrl}/platform/reset-password?token=${encodeURIComponent(params.resetToken)}${
      params.tenantSlug ? `&tenant=${encodeURIComponent(params.tenantSlug)}` : ''
    }`;
    const schoolName = params.orgName || 'منصة ارتقاء التعليمية';
    const name = params.recipientName || 'عزيزنا المستخدم';

    const subject = `استعادة كلمة المرور - ${schoolName}`;

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${subject}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #060b18; color: #e2e8f0; margin: 0; padding: 24px; direction: rtl; }
          .card { max-width: 540px; margin: 0 auto; background-color: #0f172a; border: 1px solid #1e293b; border-radius: 20px; padding: 32px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5); }
          .header { text-align: center; margin-bottom: 24px; }
          .logo { display: inline-block; width: 44px; height: 44px; line-height: 44px; text-align: center; border-radius: 12px; background: linear-gradient(135deg, #10b981, #14b8a6); color: #022c22; font-weight: 900; font-size: 22px; }
          h2 { color: #f8fafc; font-size: 20px; margin-top: 16px; margin-bottom: 8px; }
          p { color: #94a3b8; font-size: 14px; line-height: 1.6; margin: 12px 0; }
          .btn-container { text-align: center; margin: 28px 0; }
          .btn { display: inline-block; background-color: #10b981; color: #022c22; font-weight: 700; text-decoration: none; padding: 12px 28px; border-radius: 12px; font-size: 14px; }
          .footer { text-align: center; margin-top: 24px; border-top: 1px solid #1e293b; pt: 16px; font-size: 12px; color: #64748b; }
          .warning { background-color: #1e1b4b; border: 1px solid #3730a3; border-radius: 10px; padding: 12px; font-size: 12px; color: #c7d2fe; margin-top: 20px; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <div class="logo">R</div>
            <h2>طلب استعادة كلمة المرور</h2>
          </div>
          <p>مرحباً ${name}،</p>
          <p>تلقينا طلباً لإعادة تعيين كلمة المرور الخاصة بحسابك في <strong>${schoolName}</strong>.</p>
          <p>لتعيين كلمة مرور جديدة، يرجى الضغط على الزر التالي (الرابط صالح لمدة 60 دقيقة فقط):</p>
          <div class="btn-container">
            <a href="${resetUrl}" class="btn" target="_blank">إعادة تعيين كلمة المرور</a>
          </div>
          <p style="font-size: 12px; color: #64748b;">إذا لم تكن قد طلبت استعادة كلمة المرور، يمكنك تجاهل هذا البريد الإلكتروني بأمان.</p>
          <div class="warning">
            🔒 لحماية أمان حسابك، لا تشارك هذا الرابط مع أي شخص.
          </div>
          <div class="footer">
            <p>© ${new Date().getFullYear()} ${schoolName} - مدعوم بواسطة نظام ارتقاء RTIQA</p>
          </div>
        </div>
      </body>
      </html>
    `;

    return this.sendMail({
      to: params.to,
      subject,
      html,
      text: `${subject}\n\n${resetUrl}\n\nالرابط صالح لمدة ساعة واحدة.`,
    });
  }

  /**
   * Sends the first-password setup link for an account provisioned by a school.
   */
  public async sendAccountSetupEmail(params: AccountSetupEmailParams): Promise<{ success: boolean; error?: string }> {
    const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const setupUrl = `${appUrl}/platform/setup-account?token=${encodeURIComponent(params.setupToken)}${
      params.tenantSlug ? `&tenant=${encodeURIComponent(params.tenantSlug)}` : ''
    }`;
    const schoolName = params.orgName || 'منصة رتقاء التعليمية';
    const name = params.recipientName || 'عزيزنا المستخدم';
    const subject = `إعداد الدخول إلى حسابك - ${schoolName}`;

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${escapeHtmlText(subject)}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #060b18; color: #e2e8f0; margin: 0; padding: 24px; direction: rtl; }
          .card { max-width: 540px; margin: 0 auto; background-color: #0f172a; border: 1px solid #1e293b; border-radius: 20px; padding: 32px; }
          .header { text-align: center; margin-bottom: 24px; }
          .logo { display: inline-block; width: 44px; height: 44px; line-height: 44px; text-align: center; border-radius: 12px; background: linear-gradient(135deg, #10b981, #14b8a6); color: #022c22; font-weight: 900; font-size: 22px; }
          h2 { color: #f8fafc; font-size: 20px; margin-top: 16px; margin-bottom: 8px; }
          p { color: #94a3b8; font-size: 14px; line-height: 1.7; margin: 12px 0; }
          .btn-container { text-align: center; margin: 28px 0; }
          .btn { display: inline-block; background-color: #10b981; color: #022c22; font-weight: 700; text-decoration: none; padding: 12px 28px; border-radius: 12px; font-size: 14px; }
          .warning { background-color: #1e1b4b; border: 1px solid #3730a3; border-radius: 10px; padding: 12px; font-size: 12px; color: #c7d2fe; margin-top: 20px; }
          .footer { text-align: center; margin-top: 24px; border-top: 1px solid #1e293b; padding-top: 16px; font-size: 12px; color: #64748b; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <div class="logo">R</div>
            <h2>أكمل إعداد الدخول إلى حسابك</h2>
          </div>
          <p>مرحباً ${escapeHtmlText(name)}،</p>
          <p>أنشأت لك إدارة <strong>${escapeHtmlText(schoolName)}</strong> حساباً في منصة رتقاء. بقي أن تختار كلمة المرور الخاصة بك بنفسك.</p>
          <p>اضغط على الزر التالي لإعداد كلمة المرور. الرابط صالح لمدة 7 أيام ويستخدم مرة واحدة فقط.</p>
          <div class="btn-container">
            <a href="${setupUrl}" class="btn" target="_blank">إعداد كلمة المرور</a>
          </div>
          <div class="warning">🔒 لا تشارك رابط إعداد الدخول مع أي شخص.</div>
          <div class="footer">
            <p>© ${new Date().getFullYear()} ${escapeHtmlText(schoolName)} - منصة رتقاء RTIQA</p>
          </div>
        </div>
      </body>
      </html>
    `;

    return this.sendMail({
      to: params.to,
      subject,
      html,
      text: `${subject}\n\n${setupUrl}\n\nالرابط صالح لمدة 7 أيام ويستخدم مرة واحدة فقط.`,
    });
  }

  /**
   * Sends a localized invitation email to a teacher, student, or parent.
   */
  public async sendSchoolInvitationEmail(params: SchoolInvitationEmailParams): Promise<{ success: boolean; error?: string }> {
    const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const joinUrl = `${appUrl}/platform/join?code=${encodeURIComponent(params.inviteCode)}`;
    const schoolName = params.orgName || 'المؤسسة التعليمية';
    const name = params.recipientName || 'عزيزنا المستخدم';

    const roleMap: Record<string, string> = {
      TEACHER: 'معلم',
      STUDENT: 'طالب',
      PARENT: 'ولي أمر',
      ORG_ADMIN: 'مسؤول مدرسة',
    };
    const roleAr = roleMap[params.role] || params.role;

    const subject = `دعوة للانضمام إلى ${escapeHtmlText(schoolName)} كـ (${roleAr})`;

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${escapeHtmlText(subject)}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #060b18; color: #e2e8f0; margin: 0; padding: 24px; direction: rtl; }
          .card { max-width: 540px; margin: 0 auto; background-color: #0f172a; border: 1px solid #1e293b; border-radius: 20px; padding: 32px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5); }
          .header { text-align: center; margin-bottom: 24px; }
          .logo { display: inline-block; width: 44px; height: 44px; line-height: 44px; text-align: center; border-radius: 12px; background: linear-gradient(135deg, #10b981, #14b8a6); color: #022c22; font-weight: 900; font-size: 22px; }
          h2 { color: #f8fafc; font-size: 20px; margin-top: 16px; margin-bottom: 8px; }
          p { color: #94a3b8; font-size: 14px; line-height: 1.6; margin: 12px 0; }
          .btn-container { text-align: center; margin: 28px 0; }
          .btn { display: inline-block; background-color: #10b981; color: #022c22; font-weight: 700; text-decoration: none; padding: 12px 28px; border-radius: 12px; font-size: 14px; }
          .code-box { background-color: #020617; border: 1px dashed #334155; border-radius: 12px; padding: 16px; text-align: center; margin: 20px 0; font-family: monospace; font-size: 18px; font-weight: bold; color: #34d399; letter-spacing: 2px; }
          .footer { text-align: center; margin-top: 24px; border-top: 1px solid #1e293b; padding-top: 16px; font-size: 12px; color: #64748b; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <div class="logo">R</div>
            <h2>دعوة انضمام إلى المؤسسة التعليمية</h2>
          </div>
          <p>مرحباً ${escapeHtmlText(name)}،</p>
          <p>يسر إدارة <strong>${escapeHtmlText(schoolName)}</strong> دعوتك للانضمام إلى نظام المدرسة الأكاديمي والتعليمي بصفتك <strong>${roleAr}</strong>.</p>

          <div class="code-box">
            رمز الدعوة: ${params.inviteCode}
          </div>

          <p>يمكنك تفعيل حسابك والانضمام فوراً عبر الضغط على الزر أدناه:</p>
          <div class="btn-container">
            <a href="${joinUrl}" class="btn" target="_blank">قبول الدعوة وتفعيل الحساب</a>
          </div>
          <div class="footer">
            <p>© ${new Date().getFullYear()} ${escapeHtmlText(schoolName)} - منصة ارتقاء التعليمية الذكية</p>
          </div>
        </div>
      </body>
      </html>
    `;

    return this.sendMail({
      to: params.to,
      subject,
      html,
      text: `${subject}\n\n${joinUrl}\n\nافتح الرابط لقبول دعوة المدرسة.`,
    });
  }
}

export const emailService = new TransactionalEmailService();
