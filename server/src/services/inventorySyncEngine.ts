import crypto from 'node:crypto';
import type { Server as SocketIOServer } from 'socket.io';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { BLOOD_GROUPS, type BloodGroup } from './compatibility.js';
import { isStockFresh } from './eraktkosh.js';

export type SyncSourceName = 'eraktkosh' | 'uhi' | 'state_portal' | 'hospital_his';

export type SyncedAvailabilityLabel =
  | 'Available'
  | 'Limited Stock'
  | 'Out of Stock'
  | 'Availability Unverified'
  | 'Data Temporarily Unavailable';

export interface IncomingSyncRecord {
  sourceName: SyncSourceName;
  externalBankId: string;
  bankName: string;
  address: string;
  city: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  bloodGroup: BloodGroup;
  componentType: string;
  availableUnits: number | null;
  sourceReportedStatus: string;
  sourceUpdatedAt: string | null;
  verified: boolean;
}

export interface ReconciledSyncRecord extends IncomingSyncRecord {
  lastSyncedAt: string;
  verificationStatus: 'Verified' | 'Stale' | 'Unverified' | 'Unavailable';
  conflictFlag: boolean;
  conflictNote: string | null;
  rawHash: string;
}

export interface SyncReconciliationResult {
  recordsToUpsert: ReconciledSyncRecord[];
  updatedCount: number;
  unchangedCount: number;
  conflictCount: number;
}

export function computeSyncRecordHash(r: IncomingSyncRecord): string {
  const payload = JSON.stringify({
    u: r.availableUnits,
    s: r.sourceReportedStatus,
    t: r.sourceUpdatedAt,
    v: r.verified,
    n: r.bankName,
    a: r.address,
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

/**
 * Classifies synchronized stock using strict healthcare safety rules:
 * - Never shows green "Available" when data is stale or unverified.
 * - Distinguishes Out of Stock (verified 0) from Availability Unverified / Temporarily Unavailable.
 */
export function classifySyncedAvailability(
  availableUnits: number | null | undefined,
  verificationStatus: 'Verified' | 'Stale' | 'Unverified' | 'Unavailable',
  sourceUpdatedAt: string | null | undefined,
  staleMinutes: number = env.stockStaleMinutes,
  nowMs: number = Date.now(),
): SyncedAvailabilityLabel {
  if (verificationStatus === 'Unavailable') return 'Data Temporarily Unavailable';
  if (verificationStatus !== 'Verified' || availableUnits === null || availableUnits === undefined) {
    return 'Availability Unverified';
  }
  if (!isStockFresh(sourceUpdatedAt, staleMinutes, nowMs)) {
    return 'Availability Unverified';
  }
  if (availableUnits <= 0) return 'Out of Stock';
  if (availableUnits <= 4) return 'Limited Stock';
  return 'Available';
}

function normalizeBankNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Authoritative snapshot reconciliation & multi-source conflict detection:
 * - Treats each source's snapshot as authoritative (e.g. 12 -> 9 replaces 12 with 9; NEVER adds!).
 * - Skips unchanged records via rawHash (incremental updates).
 * - Flags conflicts if another source reports a different quantity for the same bank + blood group + component.
 */
export function reconcileSnapshotRecords(
  existingByKey: Map<string, { rawHash: string; availableUnits: number | null; sourceName: string; bankName: string }>,
  incoming: IncomingSyncRecord[],
  staleMinutes: number = env.stockStaleMinutes,
  nowIso: string = new Date().toISOString(),
): SyncReconciliationResult {
  const nowMs = new Date(nowIso).getTime();
  const recordsToUpsert: ReconciledSyncRecord[] = [];
  let updatedCount = 0;
  let unchangedCount = 0;
  let conflictCount = 0;

  // Build index of other sources by normalized (bankName, bloodGroup, componentType)
  const crossSourceMap = new Map<string, Array<{ sourceName: string; availableUnits: number | null }>>();
  for (const ex of existingByKey.values()) {
    const parts = ex.bankName ? normalizeBankNameKey(ex.bankName) : '';
    if (!parts) continue;
    const arr = crossSourceMap.get(parts) ?? [];
    arr.push({ sourceName: ex.sourceName, availableUnits: ex.availableUnits });
    crossSourceMap.set(parts, arr);
  }

  for (const item of incoming) {
    const rawHash = computeSyncRecordHash(item);
    const key = `${item.sourceName}:${item.externalBankId}:${item.bloodGroup}:${item.componentType}`;
    const prev = existingByKey.get(key);

    const fresh = isStockFresh(item.sourceUpdatedAt, staleMinutes, nowMs);
    const verificationStatus: ReconciledSyncRecord['verificationStatus'] =
      !item.verified || item.availableUnits === null
        ? 'Unverified'
        : fresh
          ? 'Verified'
          : 'Stale';

    // Check multi-source conflict (same bank name + group + component across distinct sources)
    let conflictFlag = false;
    let conflictNote: string | null = null;
    const bankKey = `${normalizeBankNameKey(item.bankName)}:${item.bloodGroup}:${item.componentType}`;
    for (const [eKey, eVal] of existingByKey.entries()) {
      if (eVal.sourceName === item.sourceName) continue;
      const eBankKey = `${normalizeBankNameKey(eVal.bankName)}:${eKey.split(':').slice(-2).join(':')}`;
      if (
        eBankKey === bankKey &&
        eVal.availableUnits !== null &&
        item.availableUnits !== null &&
        eVal.availableUnits !== item.availableUnits
      ) {
        conflictFlag = true;
        conflictNote = `Source conflict: ${item.sourceName} reports ${item.availableUnits}u vs ${eVal.sourceName} (${eVal.availableUnits}u). Confirm directly with blood bank.`;
        conflictCount += 1;
        break;
      }
    }

    if (prev && prev.rawHash === rawHash && !conflictFlag) {
      unchangedCount += 1;
      continue;
    }

    updatedCount += 1;
    recordsToUpsert.push({
      ...item,
      lastSyncedAt: nowIso,
      verificationStatus,
      conflictFlag,
      conflictNote,
      rawHash,
    });
  }

  return { recordsToUpsert, updatedCount, unchangedCount, conflictCount };
}

export interface ProviderDescriptor {
  sourceName: SyncSourceName;
  displayName: string;
  url: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
  supportsWebhooks: boolean;
}

export function getConfiguredSyncProviders(): ProviderDescriptor[] {
  return [
    {
      sourceName: 'eraktkosh',
      displayName: 'e-RaktKosh (MoHFW National Portal)',
      url: env.eraktkoshApiUrl,
      apiKey: env.eraktkoshApiKey,
      supportsWebhooks: Boolean(env.syncWebhookSecret),
    },
    {
      sourceName: 'uhi',
      displayName: 'National Health Authority (UHI)',
      url: env.uhiGatewayUrl,
      apiKey: env.uhiApiKey,
      extraHeaders: env.uhiSubscriberId ? { 'X-Subscriber-Id': env.uhiSubscriberId } : undefined,
      supportsWebhooks: Boolean(env.syncWebhookSecret),
    },
    {
      sourceName: 'state_portal',
      displayName: 'State Blood Bank Inventory Portal',
      url: env.statePortalApiUrl,
      apiKey: env.statePortalApiKey,
      supportsWebhooks: Boolean(env.syncWebhookSecret),
    },
    {
      sourceName: 'hospital_his',
      displayName: 'Authorized Hospital HIS Inventory Feed',
      url: env.hospitalHisApiUrl,
      apiKey: env.hospitalHisApiKey,
      supportsWebhooks: Boolean(env.syncWebhookSecret),
    },
  ];
}

function normalizeIncomingRows(
  sourceName: SyncSourceName,
  rawRows: Array<Record<string, unknown>>,
): IncomingSyncRecord[] {
  const out: IncomingSyncRecord[] = [];
  for (const row of rawRows) {
    const bgRaw = String(row.bloodGroup ?? row.blood_group ?? '').trim().toUpperCase();
    if (!(BLOOD_GROUPS as readonly string[]).includes(bgRaw)) continue;
    const compRaw = String(row.component ?? row.componentType ?? row.component_type ?? 'Whole Blood').trim();
    const unitsRaw = row.availableUnits ?? row.units ?? row.available_units;
    const units =
      unitsRaw === null || unitsRaw === undefined || Number.isNaN(Number(unitsRaw))
        ? null
        : Math.max(0, Math.floor(Number(unitsRaw)));
    const lat = row.lat !== undefined ? Number(row.lat) : row.latitude !== undefined ? Number(row.latitude) : null;
    const lng = row.lng !== undefined ? Number(row.lng) : row.longitude !== undefined ? Number(row.longitude) : null;

    out.push({
      sourceName,
      externalBankId: String(row.id ?? row.bloodBankId ?? row.externalBankId ?? `${row.name || 'bank'}`).slice(0, 140),
      bankName: String(row.name ?? row.bloodBankName ?? row.bankName ?? 'Unnamed Blood Bank').trim(),
      address: String(row.address ?? 'Address unavailable').trim(),
      city: row.city ? String(row.city) : null,
      state: row.state ? String(row.state) : null,
      lat: lat !== null && Number.isFinite(lat) ? lat : null,
      lng: lng !== null && Number.isFinite(lng) ? lng : null,
      phone: row.phone ? String(row.phone) : null,
      bloodGroup: bgRaw as BloodGroup,
      componentType: compRaw || 'Whole Blood',
      availableUnits: units,
      sourceReportedStatus: String(row.status ?? (units === null ? 'Unverified' : units > 0 ? 'Available' : 'Out of Stock')),
      sourceUpdatedAt: row.lastUpdated ? String(row.lastUpdated) : row.sourceUpdatedAt ? String(row.sourceUpdatedAt) : null,
      verified: units !== null,
    });
  }
  return out;
}

async function fetchWithRetry(
  url: string,
  headers: Record<string, string>,
  retries = 2,
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  let attempt = 0;
  while (attempt <= retries) {
    try {
      const res = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(10000) });
      if (res.status === 429) {
        return { ok: false, status: 429, error: 'Rate limited (HTTP 429) by upstream provider.' };
      }
      if (!res.ok) {
        if (res.status >= 500 && attempt < retries) {
          attempt += 1;
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        return { ok: false, status: res.status, error: `Upstream HTTP ${res.status}` };
      }
      return { ok: true, status: res.status, data: await res.json() };
    } catch (err) {
      if (attempt < retries) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      return { ok: false, status: 503, error: err instanceof Error ? err.message : 'Network error' };
    }
  }
  return { ok: false, status: 503, error: 'Sync retries exhausted' };
}

export class InventorySyncEngine {
  private io: SocketIOServer;
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(io: SocketIOServer) {
    this.io = io;
  }

  async ensureSourcesSeeded(): Promise<void> {
    try {
      for (const p of getConfiguredSyncProviders()) {
        const configured = Boolean(p.url && p.apiKey);
        await query(
          `INSERT INTO inventory_sync_sources
            (source_name, display_name, sync_interval_minutes, supports_webhooks, connection_status)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (source_name) DO UPDATE
           SET display_name = EXCLUDED.display_name,
               sync_interval_minutes = EXCLUDED.sync_interval_minutes,
               supports_webhooks = EXCLUDED.supports_webhooks,
               connection_status = CASE
                 WHEN $5 = 'unconfigured' THEN 'unconfigured'
                 WHEN inventory_sync_sources.connection_status = 'unconfigured' THEN 'connected'
                 ELSE inventory_sync_sources.connection_status
               END,
               updated_at = NOW()`,
          [p.sourceName, p.displayName, env.syncIntervalMinutes, p.supportsWebhooks, configured ? 'connected' : 'unconfigured'],
        );
      }
    } catch {
      // DB offline — skip silently
    }
  }

  async persistIncomingSnapshot(
    sourceName: SyncSourceName,
    incoming: IncomingSyncRecord[],
    regionQuery: string | null = null,
    startedAtMs: number = Date.now(),
  ): Promise<SyncReconciliationResult> {
    const existingRows = await query<{
      source_name: string;
      external_bank_id: string;
      blood_group: string;
      component_type: string;
      raw_hash: string;
      available_units: number | null;
      bank_name: string;
    }>(
      `SELECT source_name, external_bank_id, blood_group, component_type, raw_hash, available_units, bank_name
       FROM synchronized_blood_inventory`,
    );

    const existingMap = new Map<
      string,
      { rawHash: string; availableUnits: number | null; sourceName: string; bankName: string }
    >();
    for (const r of existingRows.rows) {
      existingMap.set(`${r.source_name}:${r.external_bank_id}:${r.blood_group}:${r.component_type}`, {
        rawHash: r.raw_hash,
        availableUnits: r.available_units,
        sourceName: r.source_name,
        bankName: r.bank_name,
      });
    }

    const nowIso = new Date().toISOString();
    const result = reconcileSnapshotRecords(existingMap, incoming, env.stockStaleMinutes, nowIso);

    for (const rec of result.recordsToUpsert) {
      await query(
        `INSERT INTO synchronized_blood_inventory
          (source_name, external_bank_id, bank_name, address, city, state, lat, lng, phone,
           blood_group, component_type, available_units, source_reported_status,
           source_updated_at, last_synced_at, verification_status, conflict_flag, conflict_note, raw_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         ON CONFLICT (source_name, external_bank_id, blood_group, component_type) DO UPDATE
         SET bank_name = EXCLUDED.bank_name,
             address = EXCLUDED.address,
             city = EXCLUDED.city,
             state = EXCLUDED.state,
             lat = EXCLUDED.lat,
             lng = EXCLUDED.lng,
             phone = EXCLUDED.phone,
             available_units = EXCLUDED.available_units,
             source_reported_status = EXCLUDED.source_reported_status,
             source_updated_at = EXCLUDED.source_updated_at,
             last_synced_at = EXCLUDED.last_synced_at,
             verification_status = EXCLUDED.verification_status,
             conflict_flag = EXCLUDED.conflict_flag,
             conflict_note = EXCLUDED.conflict_note,
             raw_hash = EXCLUDED.raw_hash`,
        [
          rec.sourceName,
          rec.externalBankId,
          rec.bankName,
          rec.address,
          rec.city,
          rec.state,
          rec.lat,
          rec.lng,
          rec.phone,
          rec.bloodGroup,
          rec.componentType,
          rec.availableUnits,
          rec.sourceReportedStatus,
          rec.sourceUpdatedAt,
          rec.lastSyncedAt,
          rec.verificationStatus,
          rec.conflictFlag,
          rec.conflictNote,
          rec.rawHash,
        ],
      );
    }

    const durationMs = Date.now() - startedAtMs;
    await query(
      `UPDATE inventory_sync_sources
       SET connection_status = 'connected',
           last_successful_sync_at = NOW(),
           last_error = NULL,
           records_synced_total = records_synced_total + $2,
           updated_at = NOW()
       WHERE source_name = $1`,
      [sourceName, incoming.length],
    );

    await query(
      `INSERT INTO inventory_sync_logs
        (source_name, region_query, records_synced, updated_count, unchanged_count, conflict_count, duration_ms, status, message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'success', $8)`,
      [
        sourceName,
        regionQuery,
        incoming.length,
        result.updatedCount,
        result.unchangedCount,
        result.conflictCount,
        durationMs,
        `Synced ${incoming.length} record(s): ${result.updatedCount} updated, ${result.unchangedCount} unchanged, ${result.conflictCount} conflict(s).`,
      ],
    );

    if (result.updatedCount > 0) {
      this.io.emit('inventory:synced', {
        sourceName,
        updatedCount: result.updatedCount,
        conflictCount: result.conflictCount,
        lastSyncedAt: nowIso,
      });
    }

    return result;
  }

  async ingestWebhookSnapshot(
    sourceName: SyncSourceName,
    rawRows: Array<Record<string, unknown>>,
  ): Promise<SyncReconciliationResult> {
    await this.ensureSourcesSeeded();
    const normalized = normalizeIncomingRows(sourceName, rawRows);
    return this.persistIncomingSnapshot(sourceName, normalized, 'webhook_push', Date.now());
  }

  async runSyncCycle(trigger: 'scheduler' | 'admin_manual' = 'scheduler'): Promise<{
    ranAt: string;
    sourcesChecked: number;
    updatedRecords: number;
    errors: string[];
  }> {
    if (this.isRunning) {
      return {
        ranAt: new Date().toISOString(),
        sourcesChecked: 0,
        updatedRecords: 0,
        errors: ['Synchronization cycle already in progress.'],
      };
    }

    this.isRunning = true;
    const ranAt = new Date().toISOString();
    let sourcesChecked = 0;
    let updatedRecords = 0;
    const errors: string[] = [];

    try {
      await this.ensureSourcesSeeded();
      for (const p of getConfiguredSyncProviders()) {
        if (!p.url || !p.apiKey) continue;
        sourcesChecked += 1;
        const startedMs = Date.now();
        try {
          await query(
            `UPDATE inventory_sync_sources SET last_sync_started_at = NOW() WHERE source_name = $1`,
            [p.sourceName],
          );
          const resp = await fetchWithRetry(p.url, {
            Accept: 'application/json',
            Authorization: `Bearer ${p.apiKey}`,
            ...(p.extraHeaders || {}),
          });
          if (!resp.ok) {
            const errMsg = resp.error || `HTTP ${resp.status}`;
            errors.push(`${p.sourceName}: ${errMsg}`);
            await query(
              `UPDATE inventory_sync_sources
               SET connection_status = $2, last_error = $3, updated_at = NOW()
               WHERE source_name = $1`,
              [p.sourceName, resp.status === 429 ? 'rate_limited' : 'error', errMsg],
            );
            await query(
              `INSERT INTO inventory_sync_logs (source_name, region_query, records_synced, status, message, duration_ms)
               VALUES ($1, $2, 0, 'error', $3, $4)`,
              [p.sourceName, trigger, errMsg, Date.now() - startedMs],
            );
            continue;
          }

          const payload = resp.data as {
            bloodBanks?: Array<Record<string, unknown>>;
            data?: Array<Record<string, unknown>>;
            results?: Array<Record<string, unknown>>;
          };
          const rawRows = Array.isArray(payload?.bloodBanks)
            ? payload.bloodBanks
            : Array.isArray(payload?.data)
              ? payload.data
              : Array.isArray(payload?.results)
                ? payload.results
                : [];
          const normalized = normalizeIncomingRows(p.sourceName, rawRows);
          const res = await this.persistIncomingSnapshot(p.sourceName, normalized, trigger, startedMs);
          updatedRecords += res.updatedCount;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Sync failed';
          errors.push(`${p.sourceName}: ${msg}`);
        }
      }
    } finally {
      this.isRunning = false;
    }

    return { ranAt, sourcesChecked, updatedRecords, errors };
  }

  start(): void {
    void this.ensureSourcesSeeded();
    const intervalMs = env.syncIntervalMinutes * 60 * 1000;
    this.timer = setInterval(() => {
      void this.runSyncCycle('scheduler');
    }, intervalMs);
    this.timer.unref();
    // Run initial non-blocking sync check on boot
    void this.runSyncCycle('scheduler');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
