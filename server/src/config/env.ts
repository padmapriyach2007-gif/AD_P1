import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const rawOrigins = process.env.CORS_ORIGIN || 'http://localhost:5173';
const ephemeralSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  port: Number.parseInt(process.env.PORT || '4000', 10),
  corsOrigins: rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  googleMapsServerApiKey: (process.env.GOOGLE_MAPS_SERVER_API_KEY || '').trim(),
  eraktkoshApiUrl: (process.env.ERAKTKOSH_API_URL || '').trim(),
  eraktkoshApiKey: (process.env.ERAKTKOSH_API_KEY || '').trim(),
  uhiGatewayUrl: (process.env.UHI_GATEWAY_URL || '').trim(),
  uhiSubscriberId: (process.env.UHI_SUBSCRIBER_ID || '').trim(),
  uhiApiKey: (process.env.UHI_API_KEY || '').trim(),
  statePortalApiUrl: (process.env.STATE_PORTAL_API_URL || '').trim(),
  statePortalApiKey: (process.env.STATE_PORTAL_API_KEY || '').trim(),
  hospitalHisApiUrl: (process.env.HOSPITAL_HIS_API_URL || '').trim(),
  hospitalHisApiKey: (process.env.HOSPITAL_HIS_API_KEY || '').trim(),
  syncIntervalMinutes: Math.max(1, Number.parseInt(process.env.SYNC_INTERVAL_MINUTES || '10', 10)),
  syncWebhookSecret: (process.env.SYNC_WEBHOOK_SECRET || '').trim(),
  stockStaleMinutes: Number.parseInt(process.env.STOCK_STALE_MINUTES || '120', 10),
  jwtSecret: (process.env.JWT_SECRET || '').trim() || ephemeralSecret,
  donationIntervalDays: Number.parseInt(process.env.DONATION_INTERVAL_DAYS || '90', 10),
  whatsappConfigured: Boolean((process.env.WHATSAPP_API_TOKEN || '').trim()),
  fcmConfigured: Boolean((process.env.FCM_SERVER_KEY || '').trim()),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim(),
  openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  openaiModel: (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
  rateLimitWindowMs: Number.parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
  rateLimitMaxGeneral: Number.parseInt(process.env.RATE_LIMIT_MAX_GENERAL || '120', 10),
  rateLimitMaxGoogleProxy: Number.parseInt(process.env.RATE_LIMIT_MAX_GOOGLE_PROXY || '45', 10),
};

export function hasGoogleMapsServerKey(): boolean {
  return env.googleMapsServerApiKey.length > 0;
}

export function hasDatabaseUrl(): boolean {
  return env.databaseUrl.length > 0;
}
