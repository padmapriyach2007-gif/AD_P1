import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  type InventorySyncEngine,
  type SyncSourceName,
  classifySyncedAvailability,
  getConfiguredSyncProviders,
} from '../services/inventorySyncEngine.js';

const VALID_SOURCES: readonly SyncSourceName[] = [
  'eraktkosh',
  'uhi',
  'state_portal',
  'hospital_his',
];

export function createInventorySyncRouter(syncEngine: InventorySyncEngine) {
  const router = Router();

  // 1. GET /api/sync/status — Admin & Dashboard synchronization monitoring
  router.get('/status', async (_req, res) => {
    const providers = getConfiguredSyncProviders().map((p) => ({
      sourceName: p.sourceName,
      displayName: p.displayName,
      configured: Boolean(p.url && p.apiKey),
      supportsWebhooks: p.supportsWebhooks,
      syncIntervalMinutes: env.syncIntervalMinutes,
    }));

    try {
      const [sourcesRes, logsRes, statsRes] = await Promise.all([
        query(
          `SELECT source_name AS "sourceName", display_name AS "displayName",
                  sync_interval_minutes AS "syncIntervalMinutes",
                  supports_webhooks AS "supportsWebhooks",
                  connection_status AS "connectionStatus",
                  last_sync_started_at AS "lastSyncStartedAt",
                  last_successful_sync_at AS "lastSuccessfulSyncAt",
                  last_error AS "lastError",
                  records_synced_total AS "recordsSyncedTotal"
           FROM inventory_sync_sources
           ORDER BY source_name ASC`,
        ),
        query(
          `SELECT id, source_name AS "sourceName", region_query AS "regionQuery",
                  records_synced AS "recordsSynced", updated_count AS "updatedCount",
                  unchanged_count AS "unchangedCount", conflict_count AS "conflictCount",
                  duration_ms AS "durationMs", status, message, synced_at AS "syncedAt"
           FROM inventory_sync_logs
           ORDER BY synced_at DESC
           LIMIT 30`,
        ),
        query<{
          totalRecords: string;
          verifiedRecords: string;
          outdatedRecords: string;
          conflictRecords: string;
          lastSyncedAt: string | null;
        }>(
          `SELECT COUNT(*)::text AS "totalRecords",
                  COUNT(*) FILTER (WHERE verification_status = 'Verified')::text AS "verifiedRecords",
                  COUNT(*) FILTER (WHERE verification_status IN ('Stale','Unverified'))::text AS "outdatedRecords",
                  COUNT(*) FILTER (WHERE conflict_flag = TRUE)::text AS "conflictRecords",
                  MAX(last_synced_at)::text AS "lastSyncedAt"
           FROM synchronized_blood_inventory`,
        ),
      ]);

      res.json({
        databaseConnected: true,
        schedulerActive: true,
        syncIntervalMinutes: env.syncIntervalMinutes,
        staleThresholdMinutes: env.stockStaleMinutes,
        providers,
        sources: sourcesRes.rows,
        stats: statsRes.rows[0] ?? {
          totalRecords: '0',
          verifiedRecords: '0',
          outdatedRecords: '0',
          conflictRecords: '0',
          lastSyncedAt: null,
        },
        logs: logsRes.rows,
      });
    } catch {
      res.json({
        databaseConnected: false,
        schedulerActive: true,
        syncIntervalMinutes: env.syncIntervalMinutes,
        staleThresholdMinutes: env.stockStaleMinutes,
        providers,
        sources: providers.map((p) => ({
          sourceName: p.sourceName,
          displayName: p.displayName,
          syncIntervalMinutes: p.syncIntervalMinutes,
          supportsWebhooks: p.supportsWebhooks,
          connectionStatus: p.configured ? 'connected' : 'unconfigured',
          lastSyncStartedAt: null,
          lastSuccessfulSyncAt: null,
          lastError: null,
          recordsSyncedTotal: 0,
        })),
        stats: {
          totalRecords: '0',
          verifiedRecords: '0',
          outdatedRecords: '0',
          conflictRecords: '0',
          lastSyncedAt: null,
        },
        logs: [],
      });
    }
  });

  // 2. GET /api/sync/inventory — Query synchronized stock with strict freshness labels
  router.get('/inventory', async (req, res, next) => {
    try {
      const bg = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup.trim() : '';
      const comp = typeof req.query.component === 'string' ? req.query.component.trim() : '';
      const source = typeof req.query.sourceName === 'string' ? req.query.sourceName.trim() : '';

      const params: string[] = [];
      const where: string[] = [];
      if (bg && bg !== 'ALL') {
        params.push(bg);
        where.push(`blood_group = $${params.length}`);
      }
      if (comp && comp !== 'ALL') {
        params.push(comp);
        where.push(`LOWER(component_type) = LOWER($${params.length})`);
      }
      if (source && source !== 'ALL') {
        params.push(source);
        where.push(`source_name = $${params.length}`);
      }
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = await query<{
        id: string;
        sourceName: string;
        externalBankId: string;
        bankName: string;
        address: string;
        city: string | null;
        state: string | null;
        lat: number | null;
        lng: number | null;
        phone: string | null;
        bloodGroup: string;
        componentType: string;
        availableUnits: number | null;
        sourceReportedStatus: string;
        sourceUpdatedAt: string | null;
        lastSyncedAt: string;
        verificationStatus: 'Verified' | 'Stale' | 'Unverified' | 'Unavailable';
        conflictFlag: boolean;
        conflictNote: string | null;
      }>(
        `SELECT id, source_name AS "sourceName", external_bank_id AS "externalBankId",
                bank_name AS "bankName", address, city, state, lat, lng, phone,
                blood_group AS "bloodGroup", component_type AS "componentType",
                available_units AS "availableUnits", source_reported_status AS "sourceReportedStatus",
                source_updated_at::text AS "sourceUpdatedAt",
                last_synced_at::text AS "lastSyncedAt",
                verification_status AS "verificationStatus",
                conflict_flag AS "conflictFlag", conflict_note AS "conflictNote"
         FROM synchronized_blood_inventory
         ${whereSql}
         ORDER BY last_synced_at DESC
         LIMIT 200`,
        params,
      );

      const records = rows.rows.map((r) => ({
        ...r,
        availabilityLabel: classifySyncedAvailability(
          r.availableUnits,
          r.verificationStatus,
          r.sourceUpdatedAt,
        ),
      }));

      res.json({
        lastSyncedAt: records[0]?.lastSyncedAt ?? null,
        staleThresholdMinutes: env.stockStaleMinutes,
        records,
      });
    } catch (err) {
      next(err);
    }
  });

  // 3. POST /api/sync/trigger — Admin-only manual sync trigger (supplements scheduler)
  router.post(
    '/trigger',
    requireAuth,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res) => {
      const outcome = await syncEngine.runSyncCycle('admin_manual');
      try {
        await query(
          `INSERT INTO audit_logs (user_id, user_role, action, entity_type, details)
           VALUES ($1, $2, 'ADMIN_MANUAL_SYNC_TRIGGERED', 'inventory_sync', $3::jsonb)`,
          [req.user!.sub, req.user!.role, JSON.stringify(outcome)],
        );
      } catch {
        // Non-fatal if DB offline
      }
      res.json(outcome);
    },
  );

  // 4. POST /api/sync/webhook/:source — Real-time push webhook ingestion (prioritized over polling)
  router.post('/webhook/:source', async (req, res, next) => {
    try {
      const src = req.params.source as SyncSourceName;
      if (!VALID_SOURCES.includes(src)) {
        res.status(400).json({ error: 'Unsupported sync source.' });
        return;
      }
      if (!env.syncWebhookSecret) {
        res.status(503).json({ error: 'SYNC_WEBHOOK_SECRET is not configured on this server.' });
        return;
      }
      const supplied = String(
        req.headers['x-webhook-secret'] ||
          (req.headers.authorization?.startsWith('Bearer ')
            ? req.headers.authorization.slice(7)
            : ''),
      );
      const a = Buffer.from(supplied);
      const b = Buffer.from(env.syncWebhookSecret);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Invalid webhook secret.' });
        return;
      }

      const schema = z.object({
        records: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid webhook payload: expected { records: [...] }.' });
        return;
      }

      const outcome = await syncEngine.ingestWebhookSnapshot(src, parsed.data.records);
      res.status(200).json({
        ok: true,
        sourceName: src,
        updatedCount: outcome.updatedCount,
        unchangedCount: outcome.unchangedCount,
        conflictCount: outcome.conflictCount,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
