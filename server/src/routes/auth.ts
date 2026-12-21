import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { hashApiKey, verifyApiKey } from '../middleware/security.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { signAuthToken, type UserRole } from '../services/auth.js';

export const authRouter = Router();

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(180),
  phone: z.string().trim().min(6).max(40).optional(),
  password: z.string().min(8).max(128),
  role: z.enum(['donor', 'patient', 'blood_bank']),
  preferredLanguage: z.enum(['en', 'te', 'hi']).default('en'),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

authRouter.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
      return;
    }

    const d = parsed.data;
    const emailLower = d.email.toLowerCase();
    const existing = await query('SELECT id FROM users WHERE email = $1', [emailLower]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashApiKey(d.password);
    const inserted = await query<{
      id: string;
      fullName: string;
      email: string;
      phone: string | null;
      role: UserRole;
      preferredLanguage: string;
      accountStatus: string;
      createdAt: string;
    }>(
      `INSERT INTO users (full_name, email, phone, password_hash, role, preferred_language)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, full_name AS "fullName", email, phone, role,
                 preferred_language AS "preferredLanguage",
                 account_status AS "accountStatus", created_at AS "createdAt"`,
      [d.fullName, emailLower, d.phone ?? null, passwordHash, d.role, d.preferredLanguage],
    );

    const user = inserted.rows[0];
    await query(
      `INSERT INTO audit_logs (user_id, user_role, action, entity_type, entity_id, details)
       VALUES ($1,$2,'USER_REGISTERED','user',$1,$3::jsonb)`,
      [user.id, user.role, JSON.stringify({ email: user.email, role: user.role })],
    );

    const token = signAuthToken({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    });

    res.status(201).json({ user, token });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const result = await query<{
      id: string;
      fullName: string;
      email: string;
      phone: string | null;
      role: UserRole;
      password_hash: string;
      preferredLanguage: string;
      accountStatus: string;
    }>(
      `SELECT id, full_name AS "fullName", email, phone, role, password_hash,
              preferred_language AS "preferredLanguage",
              account_status AS "accountStatus"
       FROM users
       WHERE email = $1`,
      [parsed.data.email.toLowerCase()],
    );

    if (result.rows.length === 0) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const row = result.rows[0];
    if (row.accountStatus !== 'active') {
      res.status(403).json({ error: 'This account is not active. Contact an administrator.' });
      return;
    }
    if (!verifyApiKey(parsed.data.password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: row.id,
      fullName: row.fullName,
      email: row.email,
      phone: row.phone,
      role: row.role,
      preferredLanguage: row.preferredLanguage,
      accountStatus: row.accountStatus,
    };

    const token = signAuthToken({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    });

    res.json({ user, token });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await query(
      `SELECT id, full_name AS "fullName", email, phone, role,
              preferred_language AS "preferredLanguage",
              account_status AS "accountStatus",
              donor_id AS "donorId", blood_bank_id AS "bloodBankId",
              hospital_id AS "hospitalId", created_at AS "createdAt"
       FROM users WHERE id = $1`,
      [req.user!.sub],
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: result.rows[0] });
  } catch (err) {
    next(err);
  }
});
