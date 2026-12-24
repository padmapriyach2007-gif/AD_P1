import crypto from 'node:crypto';

export interface SmsDispatchResult {
  dispatched: boolean;
  provider: 'twilio' | 'fast2sms' | 'msg91' | 'none';
  error?: string;
}

export function normalizeE164Phone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

export function getSmsProviderStatus() {
  const twilioReady = Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM_NUMBER,
  );
  const fast2smsReady = Boolean(process.env.FAST2SMS_API_KEY);
  const msg91Ready = Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);
  return {
    twilioConfigured: twilioReady,
    fast2smsConfigured: fast2smsReady,
    msg91Configured: msg91Ready,
    anyConfigured: twilioReady || fast2smsReady || msg91Ready,
  };
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 999999));
}

/**
 * Dispatches a real 6-digit OTP SMS using configured provider credentials.
 * Never fabricates SMS delivery when credentials are missing.
 */
export async function sendOtpSms(phoneRaw: string, otp: string): Promise<SmsDispatchResult> {
  const e164 = normalizeE164Phone(phoneRaw);
  const status = getSmsProviderStatus();

  if (status.twilioConfigured) {
    try {
      const sid = process.env.TWILIO_ACCOUNT_SID!;
      const token = process.env.TWILIO_AUTH_TOKEN!;
      const from = process.env.TWILIO_FROM_NUMBER!;
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const body = new URLSearchParams({
        To: e164,
        From: from,
        Body: `Your BloodBee Donor verification OTP is ${otp}. Valid for 5 minutes. Do not share this code.`,
      });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          dispatched: false,
          provider: 'twilio',
          error: `Twilio SMS failed (HTTP ${res.status}): ${errText.slice(0, 140)}`,
        };
      }
      return { dispatched: true, provider: 'twilio' };
    } catch (err) {
      return {
        dispatched: false,
        provider: 'twilio',
        error: err instanceof Error ? err.message : 'Twilio request failed.',
      };
    }
  }

  if (status.fast2smsConfigured) {
    try {
      const digits10 = e164.replace(/^\+91/, '').replace(/\D/g, '');
      const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: process.env.FAST2SMS_API_KEY!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'otp',
          variables_values: otp,
          numbers: digits10,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return {
          dispatched: false,
          provider: 'fast2sms',
          error: `Fast2SMS failed (HTTP ${res.status}).`,
        };
      }
      return { dispatched: true, provider: 'fast2sms' };
    } catch (err) {
      return {
        dispatched: false,
        provider: 'fast2sms',
        error: err instanceof Error ? err.message : 'Fast2SMS request failed.',
      };
    }
  }

  if (status.msg91Configured) {
    try {
      const mobileDigits = e164.replace(/\D/g, '');
      const url = new URL('https://control.msg91.com/api/v5/otp');
      url.searchParams.set('template_id', process.env.MSG91_TEMPLATE_ID!);
      url.searchParams.set('mobile', mobileDigits);
      url.searchParams.set('otp', otp);
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: { authkey: process.env.MSG91_AUTH_KEY! },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return {
          dispatched: false,
          provider: 'msg91',
          error: `MSG91 failed (HTTP ${res.status}).`,
        };
      }
      return { dispatched: true, provider: 'msg91' };
    } catch (err) {
      return {
        dispatched: false,
        provider: 'msg91',
        error: err instanceof Error ? err.message : 'MSG91 request failed.',
      };
    }
  }

  return {
    dispatched: false,
    provider: 'none',
    error:
      'No SMS OTP provider configured. Set TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_FROM_NUMBER (or FAST2SMS_API_KEY / MSG91_AUTH_KEY) in server/.env.',
  };
}
