import { env } from '../config/env.js';
import type { BloodGroup } from './compatibility.js';

export const SUPPORTED_COMPONENTS = [
  'Whole Blood',
  'PRBC',
  'Platelets',
  'FFP',
  'Cryoprecipitate',
] as const;

export type SupportedComponent = (typeof SUPPORTED_COMPONENTS)[number];

export type AvailabilityLabel =
  | 'Available'
  | 'Partially Available'
  | 'Unavailable'
  | 'Unverified';

export interface ExternalBloodBankStockRecord {
  externalId: string;
  source: 'eraktkosh' | 'uhi';
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  lat: number;
  lng: number;
  bloodGroup: BloodGroup;
  component: SupportedComponent;
  availableUnits: number | null;
  lastStockUpdatedAt: string | null;
  verified: boolean;
}

export interface StockSourceResult {
  configured: boolean;
  source: 'eraktkosh' | 'uhi' | 'none';
  records: ExternalBloodBankStockRecord[];
  error?: string;
  message?: string;
  fetchedAt: string;
}

export function isStockFresh(
  lastStockUpdatedAt: string | null | undefined,
  maxAgeMinutes = env.stockStaleMinutes,
  nowMs: number = Date.now(),
): boolean {
  if (!lastStockUpdatedAt) return false;
  const ts = new Date(lastStockUpdatedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= maxAgeMinutes * 60000;
}

export function classifyAvailability(
  availableUnits: number | null | undefined,
  requestedUnits: number,
  verified: boolean,
  lastStockUpdatedAt: string | null | undefined,
  maxAgeMinutes = env.stockStaleMinutes,
  nowMs: number = Date.now(),
): AvailabilityLabel {
  if (!verified || availableUnits === null || availableUnits === undefined) {
    return 'Unverified';
  }
  if (!isStockFresh(lastStockUpdatedAt, maxAgeMinutes, nowMs)) {
    return 'Unverified';
  }
  if (availableUnits <= 0) return 'Unavailable';
  if (availableUnits >= requestedUnits) return 'Available';
  return 'Partially Available';
}

export function getStockProviderStatus() {
  const eraktkoshReady = Boolean(env.eraktkoshApiUrl && env.eraktkoshApiKey);
  const uhiReady = Boolean(env.uhiGatewayUrl && env.uhiApiKey);
  return {
    eraktkoshConfigured: eraktkoshReady,
    uhiConfigured: uhiReady,
    anyConfigured: eraktkoshReady || uhiReady,
    staleThresholdMinutes: env.stockStaleMinutes,
  };
}

/**
 * Authorized e-RaktKosh / UHI live stock adapter.
 * Strictly NO scraping, NO bypassed authentication, NO fabricated fallback records.
 */
export async function fetchAuthorizedBloodStock(params: {
  lat: number;
  lng: number;
  radiusKm: number;
  bloodGroup: BloodGroup;
  component: SupportedComponent;
}): Promise<StockSourceResult> {
  const fetchedAt = new Date().toISOString();
  const status = getStockProviderStatus();

  if (!status.anyConfigured) {
    return {
      configured: false,
      source: 'none',
      records: [],
      message:
        'Authorized e-RaktKosh / UHI API credentials are not configured on this server. Set ERAKTKOSH_API_URL + ERAKTKOSH_API_KEY (or UHI_GATEWAY_URL + UHI_API_KEY) in server/.env to enable live verified blood stock.',
      fetchedAt,
    };
  }

  // Primary authorized source: e-RaktKosh
  if (status.eraktkoshConfigured) {
    try {
      const url = new URL(env.eraktkoshApiUrl);
      url.searchParams.set('lat', String(params.lat));
      url.searchParams.set('lng', String(params.lng));
      url.searchParams.set('radiusKm', String(params.radiusKm));
      url.searchParams.set('bloodGroup', params.bloodGroup);
      url.searchParams.set('component', params.component);

      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${env.eraktkoshApiKey}`,
        },
        signal: AbortSignal.timeout(10000),
      });

      if (!res.ok) {
        return {
          configured: true,
          source: 'eraktkosh',
          records: [],
          error: `e-RaktKosh authorized endpoint returned HTTP ${res.status}. Blood stock information unavailable.`,
          fetchedAt,
        };
      }

      const payload = (await res.json()) as {
        bloodBanks?: Array<Record<string, unknown>>;
        data?: Array<Record<string, unknown>>;
      };
      const rawRows = Array.isArray(payload.bloodBanks)
        ? payload.bloodBanks
        : Array.isArray(payload.data)
          ? payload.data
          : [];

      const records: ExternalBloodBankStockRecord[] = rawRows
        .map((row): ExternalBloodBankStockRecord | null => {
          const lat = Number(row.lat ?? row.latitude);
          const lng = Number(row.lng ?? row.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
          const unitsRaw = row.availableUnits ?? row.units;
          const units =
            unitsRaw === null || unitsRaw === undefined || Number.isNaN(Number(unitsRaw))
              ? null
              : Math.max(0, Math.floor(Number(unitsRaw)));
          return {
            externalId: String(row.id ?? row.bloodBankId ?? `${lat},${lng}`),
            source: 'eraktkosh',
            name: String(row.name ?? row.bloodBankName ?? '').trim() || 'Unnamed Blood Bank',
            address: String(row.address ?? '').trim() || 'Address unavailable',
            city: row.city ? String(row.city) : null,
            phone: row.phone ? String(row.phone) : null,
            lat,
            lng,
            bloodGroup: params.bloodGroup,
            component: params.component,
            availableUnits: units,
            lastStockUpdatedAt: row.lastUpdated ? String(row.lastUpdated) : null,
            verified: units !== null,
          };
        })
        .filter((x): x is ExternalBloodBankStockRecord => x !== null);

      return { configured: true, source: 'eraktkosh', records, fetchedAt };
    } catch (err) {
      return {
        configured: true,
        source: 'eraktkosh',
        records: [],
        error: `e-RaktKosh request failed: ${err instanceof Error ? err.message : 'Network error'}. Blood stock information unavailable.`,
        fetchedAt,
      };
    }
  }

  // Secondary authorized source: NHA Unified Health Interface (UHI)
  try {
    const res = await fetch(env.uhiGatewayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.uhiApiKey}`,
        ...(env.uhiSubscriberId ? { 'X-Subscriber-Id': env.uhiSubscriberId } : {}),
      },
      body: JSON.stringify({
        location: { lat: params.lat, lng: params.lng },
        radiusKm: params.radiusKm,
        bloodGroup: params.bloodGroup,
        component: params.component,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      return {
        configured: true,
        source: 'uhi',
        records: [],
        error: `UHI gateway returned HTTP ${res.status}. Blood stock information unavailable.`,
        fetchedAt,
      };
    }

    const payload = (await res.json()) as { results?: Array<Record<string, unknown>> };
    const records: ExternalBloodBankStockRecord[] = (payload.results ?? [])
      .map((row): ExternalBloodBankStockRecord | null => {
        const lat = Number(row.lat ?? row.latitude);
        const lng = Number(row.lng ?? row.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const unitsRaw = row.availableUnits ?? row.units;
        const units =
          unitsRaw === null || unitsRaw === undefined || Number.isNaN(Number(unitsRaw))
            ? null
            : Math.max(0, Math.floor(Number(unitsRaw)));
        return {
          externalId: String(row.id ?? `${lat},${lng}`),
          source: 'uhi',
          name: String(row.name ?? '').trim() || 'Unnamed Blood Bank',
          address: String(row.address ?? '').trim() || 'Address unavailable',
          city: row.city ? String(row.city) : null,
          phone: row.phone ? String(row.phone) : null,
          lat,
          lng,
          bloodGroup: params.bloodGroup,
          component: params.component,
          availableUnits: units,
          lastStockUpdatedAt: row.lastUpdated ? String(row.lastUpdated) : null,
          verified: units !== null,
        };
      })
      .filter((x): x is ExternalBloodBankStockRecord => x !== null);

    return { configured: true, source: 'uhi', records, fetchedAt };
  } catch (err) {
    return {
      configured: true,
      source: 'uhi',
      records: [],
      error: `UHI gateway request failed: ${err instanceof Error ? err.message : 'Network error'}. Blood stock information unavailable.`,
      fetchedAt,
    };
  }
}
