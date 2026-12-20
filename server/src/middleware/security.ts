import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export function generateApiKey(): string {
  return `bl_live_${crypto.randomBytes(24).toString('base64url')}`;
}

export function hashApiKey(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyApiKey(secret: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(secret, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function errorHandler(
  err: Error & { statusCode?: number; code?: string },
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
  const safeMessage =
    status >= 500
      ? err.message?.includes('not configured')
        ? err.message
        : 'Internal server error'
      : err.message;
  console.error(`[api-error ${status}]`, err.message);
  res.status(status).json({
    error: safeMessage,
    code: err.code || (status === 503 ? 'SERVICE_UNAVAILABLE' : 'REQUEST_ERROR'),
  });
}
