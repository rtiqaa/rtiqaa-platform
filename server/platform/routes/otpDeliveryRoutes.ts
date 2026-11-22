import express from 'express';
import { identity } from '../identity/index.ts';
import { createRateLimiter, generateOtp, hashOtp } from '../security.ts';
import { getActiveSmsProvider, normalizePhoneNumber, type SmsSendResult, type ISmsProvider } from '../smsService.ts';

export const otpDeliveryRouter = express.Router();

const otpLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 10,
  message: 'تم تجاوز الحد المسموح لطلب رموز التحقق، يرجى الانتظار 10 دقائق.',
});

type OtpPurpose = Parameters<ISmsProvider['sendOtp']>[2];
type Delivery = { sent: true; result: SmsSendResult } | {
  sent: false;
  status: number;
  body: { success: false; error: string; message: string; provider?: string };
};

const phonePayload = (body: unknown): { phone?: unknown; purpose?: OtpPurpose } => {
  if (!body || typeof body !== 'object') return {};
  return body as { phone?: unknown; purpose?: OtpPurpose };
};

const invalidPhoneBody = (error?: string) => ({
  success: false,
  error: 'INVALID_PHONE',
  message: error || 'يرجى إدخال رقم هاتف دولي صالح',
});

const cooldownSeconds = async (phone: string): Promise<number> => {
  const existing = await identity.getLatestActivePhoneOtp(phone);
  if (!existing) return 0;
  const elapsed = (Date.now() - new Date(existing.createdAt).getTime()) / 1000;
  return Math.max(0, Math.ceil(60 - elapsed));
};

const cooldownBody = (remaining: number) => ({
  success: false,
  error: 'OTP_COOLDOWN',
  message: `يرجى الانتظار ${remaining} ثانية قبل طلب رمز جديد`,
  retryAfterSeconds: remaining,
});

const createDeliveryOtp = async (phone: string) => {
  const otp = generateOtp(6);
  const user = await identity.findUserByPhone(phone);
  const record = await identity.createPhoneOtp(phone, hashOtp(otp), user?.id, 10);
  return { otp, record };
};

const deliverCreatedOtp = async (phone: string, otp: string, otpRecord: { id: string }, purpose: OtpPurpose): Promise<Delivery> => {
  let smsResult: SmsSendResult;
  try {
    smsResult = await getActiveSmsProvider().sendOtp(phone, otp, purpose);
  } catch {
    await identity.markPhoneOtpUsed(otpRecord.id);
    return { sent: false, status: 503, body: {
      success: false, error: 'OTP_DELIVERY_UNAVAILABLE',
      message: 'خدمة إرسال رمز التحقق غير متاحة حالياً، يرجى المحاولة لاحقاً',
    } };
  }
  if (!smsResult.success) {
    await identity.markPhoneOtpUsed(otpRecord.id);
    return { sent: false, status: 502, body: {
      success: false, error: 'OTP_DELIVERY_FAILED', provider: smsResult.provider,
      message: 'تعذر إرسال رمز التحقق. يمكنك إعادة المحاولة دون انتظار مهلة الإرسال.',
    } };
  }
  return { sent: true, result: smsResult };
};

const successfulDeliveryBody = (phone: string, otp: string, result: SmsSendResult) => ({
  success: true,
  phone,
  provider: result.provider,
  isSimulated: result.isSimulated ?? false,
  expiresInSeconds: 600,
  cooldownSeconds: 60,
  message: 'تم إرسال رمز التحقق بنجاح إلى هاتفك',
  ...(process.env.NODE_ENV !== 'production' && result.isSimulated ? { devOtpCode: otp } : {}),
});

otpDeliveryRouter.post('/phone/otp/send', otpLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const { phone, purpose = 'login' } = phonePayload(req.body);
    const normalized = normalizePhoneNumber(phone);
    if (!normalized.isValid) return res.status(400).json(invalidPhoneBody(normalized.error));
    const remaining = await cooldownSeconds(normalized.e164);
    if (remaining > 0) return res.status(429).json(cooldownBody(remaining));
    const { otp, record } = await createDeliveryOtp(normalized.e164);
    const delivery = await deliverCreatedOtp(normalized.e164, otp, record, purpose);
    if (!delivery.sent) return res.status(delivery.status).json(delivery.body);
    return res.json(successfulDeliveryBody(normalized.e164, otp, delivery.result));
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
