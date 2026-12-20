import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { generateApiKey, hashApiKey, verifyApiKey } from '../middleware/security.js';
import { BLOOD_GROUPS } from '../services/compatibility.js';
import type { Server as SocketIOServer } from 'socket.io';

export function createBloodBanksRouter(io: SocketIOServer) {
  const router = Router();

  const registerSchema = z.object({
    googlePlaceId: z.string().trim().max(200).optional().nullable(),
    name: z.string().trim().min(2).max(180),
    address: z.string().trim().min(5).max(320),
    city: z.string().trim().max(120).optional().nullable(),
    country: z.string().trim().max(120).optional().nullable(),
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    phone: z.string().trim().max(40).optional().nullable(),
    email: z.string().trim().email().optional().nullable(),
  });

  router.get('/', async (_req, res, next) => {
    try {
      const result = await query(
        `SELECT id, google_place_id, name, address, city, country, lat, lng, phone, verified, updated_at
         FROM blood_banks
         ORDER BY updated_at DESC
         LIMIT 100`,
      );
      res.json({ bloodBanks: result.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/register', async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
        return;
      }

      const apiKey = generateApiKey();
      const apiKeyHash = hashApiKey(apiKey);
      const d = parsed.data;

      const result = await query(
        `INSERT INTO blood_banks (google_place_id, name, address, city, country, lat, lng, phone, email, api_key_hash, verified)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, TRUE)
         RETURNING id, google_place_id, name, address, city, country, lat, lng, phone, verified, created_at, updated_at`,
        [
          d.googlePlaceId ?? null,
          d.name,
          d.address,
          d.city ?? null,
          d.country ?? null,
          d.lat,
          d.lng,
          d.phone ?? null,
          d.email ?? null,
          apiKeyHash,
        ],
      );

      res.status(201).json({
        bloodBank: result.rows[0],
        apiKey,
        warning:
          'Save this API key securely now. It is required in the x-blood-bank-key header to publish verified inventory and respond to emergency requests.',
      });
    } catch (err: unknown) {
      if ((err as { code?: string }).code === '23505') {
        res.status(409).json({ error: 'This blood bank Google Place ID is already registered.' });
        return;
      }
      next(err);
    }
  });

  router.get('/:id/inventory', async (req, res, next) => {
    try {
      const result = await query(
        `SELECT blood_group AS "bloodGroup", units_available AS "unitsAvailable", status,
                verified_at AS "verifiedAt", updated_by AS "updatedBy"
         FROM blood_inventory
         WHERE blood_bank_id = $1
         ORDER BY blood_group ASC`,
        [req.params.id],
      );
      res.json({ bloodBankId: req.params.id, inventory: result.rows });
    } catch (err) {
      next(err);
    }
  });

  const inventoryUpdateSchema = z.object({
    updatedBy: z.string().trim().max(120).optional(),
    items: z
      .array(
        z.object({
          bloodGroup: z.enum(BLOOD_GROUPS),
          unitsAvailable: z.number().int().min(0).max(5000),
          status: z.enum(['verified', 'unavailable']).default('verified'),
        }),
      )
      .min(1)
      .max(8),
  });

  router.put('/:id/inventory', async (req, res, next) => {
    try {
      const secret = req.header('x-blood-bank-key') || '';
      if (!secret) {
        res.status(401).json({ error: 'Missing x-blood-bank-key authorization header.' });
        return;
      }

      const parsed = inventoryUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid inventory payload.', details: parsed.error.flatten() });
        return;
      }

      const bankRes = await query<{ id: string; name: string; api_key_hash: string }>(
        'SELECT id, name, api_key_hash FROM blood_banks WHERE id = $1',
        [req.params.id],
      );
      if (bankRes.rows.length === 0) {
        res.status(404).json({ error: 'Blood bank not found.' });
        return;
      }
      if (!verifyApiKey(secret, bankRes.rows[0].api_key_hash)) {
        res.status(403).json({ error: 'Invalid blood bank API key.' });
        return;
      }

      for (const item of parsed.data.items) {
        await query(
          `INSERT INTO blood_inventory (blood_bank_id, blood_group, units_available, status, verified_at, updated_by)
           VALUES ($1, $2, $3, $4, NOW(), $5)
           ON CONFLICT (blood_bank_id, blood_group)
           DO UPDATE SET units_available = EXCLUDED.units_available,
                         status = EXCLUDED.status,
                         verified_at = NOW(),
                         updated_by = EXCLUDED.updated_by`,
          [
            req.params.id,
            item.bloodGroup,
            item.unitsAvailable,
            item.status,
            parsed.data.updatedBy ?? bankRes.rows[0].name,
          ],
        );
      }

      await query('UPDATE blood_banks SET updated_at = NOW() WHERE id = $1', [req.params.id]);

      const updated = await query(
        `SELECT blood_group AS "bloodGroup", units_available AS "unitsAvailable", status,
                verified_at AS "verifiedAt", updated_by AS "updatedBy"
         FROM blood_inventory WHERE blood_bank_id = $1 ORDER BY blood_group ASC`,
        [req.params.id],
      );

      io.emit('inventory:updated', {
        bloodBankId: req.params.id,
        bloodBankName: bankRes.rows[0].name,
        inventory: updated.rows,
        updatedAt: new Date().toISOString(),
      });

      res.json({ bloodBankId: req.params.id, inventory: updated.rows });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
