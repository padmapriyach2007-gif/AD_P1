import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { query } from '../db/pool.js';
import { generateApiKey, hashApiKey, verifyApiKey } from '../middleware/security.js';
import { haversineDistanceKm } from '../services/compatibility.js';
import { DELIVERY_STATUSES, isValidDeliveryTransition, type DeliveryStatus } from '../services/privacy.js';

export function createTrackingRouter(io: SocketIOServer) {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const result = await query(
        `SELECT id, request_id AS "requestId", blood_bank_id AS "bloodBankId",
                courier_name AS "courierName", status,
                origin_lat AS "originLat", origin_lng AS "originLng",
                dest_lat AS "destLat", dest_lng AS "destLng",
                current_lat AS "currentLat", current_lng AS "currentLng",
                remaining_distance_km AS "remainingDistanceKm",
                eta_seconds AS "etaSeconds",
                updated_at AS "updatedAt", created_at AS "createdAt"
         FROM emergency_deliveries
         ORDER BY updated_at DESC
         LIMIT 50`,
      );
      res.json({ deliveries: result.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const result = await query(
        `SELECT id, request_id AS "requestId", blood_bank_id AS "bloodBankId",
                courier_name AS "courierName", status,
                origin_lat AS "originLat", origin_lng AS "originLng",
                dest_lat AS "destLat", dest_lng AS "destLng",
                current_lat AS "currentLat", current_lng AS "currentLng",
                remaining_distance_km AS "remainingDistanceKm",
                eta_seconds AS "etaSeconds",
                updated_at AS "updatedAt", created_at AS "createdAt"
         FROM emergency_deliveries
         WHERE id = $1`,
        [req.params.id],
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Delivery tracking session not found.' });
        return;
      }
      res.json({ delivery: result.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  const startSchema = z.object({
    requestId: z.string().uuid(),
    bloodBankId: z.string().uuid().optional().nullable(),
    courierName: z.string().trim().min(2).max(120),
    originLat: z.number().finite().min(-90).max(90),
    originLng: z.number().finite().min(-180).max(180),
    destLat: z.number().finite().min(-90).max(90),
    destLng: z.number().finite().min(-180).max(180),
  });

  router.post('/start', async (req, res, next) => {
    try {
      const parsed = startSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid tracking session details.', details: parsed.error.flatten() });
        return;
      }

      const d = parsed.data;
      const trackingToken = generateApiKey().replace('bl_live_', 'bl_trk_');
      const tokenHash = hashApiKey(trackingToken);
      const remainingKm = haversineDistanceKm(
        { lat: d.originLat, lng: d.originLng },
        { lat: d.destLat, lng: d.destLng },
      );

      const result = await query(
        `INSERT INTO emergency_deliveries
          (request_id, blood_bank_id, courier_name, status, origin_lat, origin_lng, dest_lat, dest_lng, current_lat, current_lng, remaining_distance_km, tracking_token_hash)
         VALUES ($1,$2,$3,'Accepted',$4,$5,$6,$7,$4,$5,$8,$9)
         RETURNING id, request_id AS "requestId", courier_name AS "courierName", status,
                   origin_lat AS "originLat", origin_lng AS "originLng",
                   dest_lat AS "destLat", dest_lng AS "destLng",
                   current_lat AS "currentLat", current_lng AS "currentLng",
                   remaining_distance_km AS "remainingDistanceKm",
                   eta_seconds AS "etaSeconds", updated_at AS "updatedAt"`,
        [
          d.requestId,
          d.bloodBankId ?? null,
          d.courierName,
          d.originLat,
          d.originLng,
          d.destLat,
          d.destLng,
          remainingKm,
          tokenHash,
        ],
      );

      io.emit('tracking:started', result.rows[0]);
      res.status(201).json({
        delivery: result.rows[0],
        trackingToken,
        warning: 'Keep this trackingToken secret. Pass it in x-tracking-token to publish live courier GPS updates.',
      });
    } catch (err) {
      next(err);
    }
  });

  const updateSchema = z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    status: z.enum(DELIVERY_STATUSES).optional(),
    remainingDistanceKm: z.number().min(0).max(20000).optional(),
    etaSeconds: z.number().int().min(0).max(864000).optional(),
  });

  router.post('/:id/update', async (req, res, next) => {
    try {
      const token = req.header('x-tracking-token') || '';
      if (!token) {
        res.status(401).json({ error: 'Missing x-tracking-token header.' });
        return;
      }

      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid GPS update payload.', details: parsed.error.flatten() });
        return;
      }

      const existingRes = await query<{
        status: DeliveryStatus;
        dest_lat: number;
        dest_lng: number;
        tracking_token_hash: string;
      }>('SELECT status, dest_lat, dest_lng, tracking_token_hash FROM emergency_deliveries WHERE id = $1', [
        req.params.id,
      ]);
      if (existingRes.rows.length === 0) {
        res.status(404).json({ error: 'Tracking session not found.' });
        return;
      }

      const existing = existingRes.rows[0];
      if (!verifyApiKey(token, existing.tracking_token_hash)) {
        res.status(403).json({ error: 'Invalid tracking token.' });
        return;
      }

      const nextStatus = parsed.data.status ?? existing.status;
      if (!isValidDeliveryTransition(existing.status, nextStatus)) {
        res.status(400).json({ error: `Cannot revert delivery status from ${existing.status} to ${nextStatus}.` });
        return;
      }

      const remainingKm =
        parsed.data.remainingDistanceKm ??
        haversineDistanceKm(
          { lat: parsed.data.lat, lng: parsed.data.lng },
          { lat: existing.dest_lat, lng: existing.dest_lng },
        );

      const updated = await query(
        `UPDATE emergency_deliveries
         SET current_lat = $2,
             current_lng = $3,
             status = $4,
             remaining_distance_km = $5,
             eta_seconds = COALESCE($6, eta_seconds),
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, request_id AS "requestId", courier_name AS "courierName", status,
                   origin_lat AS "originLat", origin_lng AS "originLng",
                   dest_lat AS "destLat", dest_lng AS "destLng",
                   current_lat AS "currentLat", current_lng AS "currentLng",
                   remaining_distance_km AS "remainingDistanceKm",
                   eta_seconds AS "etaSeconds", updated_at AS "updatedAt"`,
        [
          req.params.id,
          parsed.data.lat,
          parsed.data.lng,
          nextStatus,
          remainingKm,
          parsed.data.etaSeconds ?? null,
        ],
      );

      io.to(`tracking:${req.params.id}`).emit('tracking:updated', updated.rows[0]);
      io.emit('tracking:updated', updated.rows[0]);
      res.json({ delivery: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
