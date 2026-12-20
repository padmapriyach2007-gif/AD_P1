import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

export const generalApiLimiter = rateLimit({
  windowMs: env.rateLimitWindowMs,
  limit: env.rateLimitMaxGeneral,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down and try again shortly.' },
});

export const googleProxyLimiter = rateLimit({
  windowMs: env.rateLimitWindowMs,
  limit: env.rateLimitMaxGoogleProxy,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: 'Google Maps discovery rate limit reached for this window. Please retry in a moment.',
  },
});
