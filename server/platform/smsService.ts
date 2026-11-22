export interface SmsSendResult {
  success: boolean;
  provider: string;
  messageId?: string;
  isSimulated?: boolean;
  error?: string;
}

export interface ISmsProvider {
  name: string;
  sendOtp(phone: string, otp: string, purpose?: 'login' | 'verify' | 'reset'): Promise<SmsSendResult>;
}

const cleanPhoneDigits = (rawPhone: string): string => {
  let cleaned = rawPhone.trim().replace(/[\s\-()]/g, '');
  const arabicNumerals = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  for (let digit = 0; digit < 10; digit++) {
    cleaned = cleaned.replaceAll(arabicNumerals[digit], digit.toString());
  }
  return cleaned;
};

const saudiLocalNumber = (phone: string): string => {
  if (phone.startsWith('05') && phone.length === 10) {
    return `+966${phone.substring(1)}`;
  }
  if (phone.startsWith('5') && phone.length === 9) {
    return `+966${phone}`;
  }
  return '';
};

const internationalNumber = (phone: string): string => {
  if (phone.startsWith('00')) {
    return `+${phone.substring(2)}`;
  }
  if (phone.startsWith('+')) {
    return phone;
  }
  return saudiLocalNumber(phone) || phone;
};

export const normalizePhoneNumber = (rawPhone: unknown): { isValid: boolean; e164: string; error?: string } => {
  if (typeof rawPhone !== 'string' || !rawPhone.trim()) {
    return { isValid: false, e164: '', error: 'رقم الهاتف مطلوب' };
  }
  const cleaned = internationalNumber(cleanPhoneDigits(rawPhone));
  if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return { isValid: false, e164: cleaned, error: 'صيغة رقم الهاتف الدولي غير صالحة. يرجى إدخال الرقم مع مفتاح الدولة الدولي (مثال: +966501234567)' };
  }
  return { isValid: true, e164: cleaned };
};

export class DevConsoleSmsProvider implements ISmsProvider {
  name = 'dev-console';
  private sentMessages: Array<{ phone: string; otp: string; timestamp: number }> = [];

  sendOtp(phone: string, otp: string, purpose = 'login'): Promise<SmsSendResult> {
    if (process.env.NODE_ENV === 'production') {
      return Promise.resolve({ success: false, provider: this.name, isSimulated: true, error: 'DEV_SMS_DISABLED_IN_PRODUCTION' });
    }
    this.sentMessages.push({ phone, otp, timestamp: Date.now() });
    if (process.env.NODE_ENV !== 'test') {
      console.info(`[SMS Provider: Dev/Sandbox] Simulated OTP for ${phone} | Purpose: ${purpose}`);
    }
    return Promise.resolve({ success: true, provider: this.name, messageId: `msg_dev_${Date.now()}`, isSimulated: true });
  }

  getLastOtpForPhone(phone: string): string | undefined {
    return this.sentMessages.slice().reverse().find((m) => m.phone === phone)?.otp;
  }
}

export class TwilioSmsProvider implements ISmsProvider {
  name = 'twilio';
  constructor(
    private accountSid: string,
    private authToken: string,
    private fromNumber: string,
  ) {}

  async sendOtp(phone: string, otp: string): Promise<SmsSendResult> {
    try {
      const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`;
      const body = new URLSearchParams({
        To: phone,
        From: this.fromNumber,
        Body: `رمز التحقق الخاص بك في منصة ارتقاء التعليمية هو: ${otp} (صالح لمدة 10 دقائق). لا تشارك الرمز مع أي شخص.`,
      });
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': 'Basic ' + Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });
      if (!response.ok) {
        return { success: false, provider: this.name, error: `Twilio API Error (${response.status})` };
      }
      const data = await response.json() as { sid?: string };
      return { success: true, provider: this.name, messageId: data.sid, isSimulated: false };
    } catch (err: unknown) {
      return { success: false, provider: this.name, error: err instanceof Error ? err.message : 'Unknown Twilio network error' };
    }
  }
}

const smsSetting = (key: string): string => (process.env[key] ?? '').trim();

const configuredTwilioProvider = (): TwilioSmsProvider | undefined => {
  const sid = smsSetting('TWILIO_ACCOUNT_SID');
  const token = smsSetting('TWILIO_AUTH_TOKEN');
  const from = smsSetting('TWILIO_PHONE_NUMBER');
  if (![sid, token, from].every(Boolean)) {
    return undefined;
  }
  return new TwilioSmsProvider(sid, token, from);
};

class ProductionDisabledSmsProvider implements ISmsProvider {
  name = 'disabled-in-production';
  sendOtp(_phone: string, _otp: string): Promise<SmsSendResult> {
    return Promise.resolve({
      success: false,
      provider: this.name,
      error: 'SMS_PROVIDER_NOT_CONFIGURED'
    });
  }
}

export const getActiveSmsProvider = (): ISmsProvider => {
  if (smsSetting('SMS_PROVIDER').toLowerCase() === 'twilio') {
    const provider = configuredTwilioProvider();
    if (provider) {
      return provider;
    }
  }
  if (process.env.NODE_ENV === 'production') {
    return new ProductionDisabledSmsProvider();
  }
  return devSmsProviderInstance;
};

export const devSmsProviderInstance = new DevConsoleSmsProvider();
