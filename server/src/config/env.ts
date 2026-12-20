import dotenv from 'dotenv';

dotenv.config();

const rawOrigins = process.env.CORS_ORIGIN || 'http://localhost:5173';

export const env = {
  port: Number.parseInt(process.env.PORT || '4000', 10),
  corsOrigins: rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  googleMapsServerApiKey: (process.env.GOOGLE_MAPS_SERVER_API_KEY || '').trim(),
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
