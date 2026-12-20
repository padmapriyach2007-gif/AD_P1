import { hasDatabaseUrl } from '../config/env.js';
import { query } from '../db/pool.js';
import {
  getCompatibleDonorGroups,
  haversineDistanceKm,
  type BloodGroup,
} from './compatibility.js';
import type { DiscoveredFacility, InventoryRecord } from '../types.js';

interface RegisteredBankRow {
  id: string;
  google_place_id: string | null;
  name: string;
  address: string;
  city: string | null;
  country: string | null;
  lat: number;
  lng: number;
  phone: string | null;
  verified: boolean;
  updated_at: string;
}

interface InventoryRow {
  blood_bank_id: string;
  blood_group: BloodGroup;
  units_available: number;
  status: 'verified' | 'unavailable';
  verified_at: string;
  updated_by: string | null;
}

/**
 * Merges real registered blood banks & verified inventory from PostgreSQL into
 * Google Places-discovered facilities. Never fabricates inventory.
 */
export async function mergeVerifiedInventory(
  facilities: DiscoveredFacility[],
  origin: { lat: number; lng: number },
  radiusKm: number,
  requestedBloodGroup?: BloodGroup,
): Promise<DiscoveredFacility[]> {
  if (!hasDatabaseUrl()) {
    return facilities;
  }

  let banks: RegisteredBankRow[] = [];
  let inventoryRows: InventoryRow[] = [];

  try {
    const latDelta = (radiusKm * 1.4) / 111.32;
    const lngDelta = (radiusKm * 1.4) / (111.32 * Math.max(0.2, Math.cos((origin.lat * Math.PI) / 180)));

    const bankResult = await query<RegisteredBankRow>(
      `SELECT id, google_place_id, name, address, city, country, lat, lng, phone, verified, updated_at
       FROM blood_banks
       WHERE lat BETWEEN $1 AND $2 AND lng BETWEEN $3 AND $4`,
      [origin.lat - latDelta, origin.lat + latDelta, origin.lng - lngDelta, origin.lng + lngDelta],
    );
    banks = bankResult.rows;

    if (banks.length > 0) {
      const ids = banks.map((b) => b.id);
      const invResult = await query<InventoryRow>(
        `SELECT blood_bank_id, blood_group, units_available, status, verified_at, updated_by
         FROM blood_inventory
         WHERE blood_bank_id = ANY($1::uuid[])`,
        [ids],
      );
      inventoryRows = invResult.rows;
    }
  } catch (err) {
    console.warn('[matching] DB merge skipped:', err instanceof Error ? err.message : err);
    return facilities;
  }

  const invByBank = new Map<string, InventoryRecord[]>();
  for (const row of inventoryRows) {
    const arr = invByBank.get(row.blood_bank_id) ?? [];
    arr.push({
      bloodGroup: row.blood_group,
      unitsAvailable: row.units_available,
      status: row.status,
      verifiedAt: row.verified_at,
      updatedBy: row.updated_by,
    });
    invByBank.set(row.blood_bank_id, arr);
  }

  const compatibleSet = requestedBloodGroup
    ? new Set<BloodGroup>(getCompatibleDonorGroups(requestedBloodGroup))
    : null;

  const bankByPlaceId = new Map<string, RegisteredBankRow>();
  const unmatchedBanks: RegisteredBankRow[] = [];

  for (const b of banks) {
    if (b.google_place_id) bankByPlaceId.set(b.google_place_id, b);
    else unmatchedBanks.push(b);
  }

  const matchedBankIds = new Set<string>();

  const attachInventory = (
    target: DiscoveredFacility,
    bank: RegisteredBankRow,
  ): DiscoveredFacility => {
    matchedBankIds.add(bank.id);
    const inv = invByBank.get(bank.id) ?? [];
    const lastUpdated =
      inv.length > 0
        ? inv.reduce((latest, cur) => (cur.verifiedAt > latest ? cur.verifiedAt : latest), inv[0].verifiedAt)
        : bank.updated_at;

    const compatibleRecords = compatibleSet
      ? inv.filter((r) => compatibleSet.has(r.bloodGroup) && r.status === 'verified' && r.unitsAvailable > 0)
      : inv.filter((r) => r.status === 'verified' && r.unitsAvailable > 0);

    const compatibleUnits = compatibleRecords.reduce((sum, r) => sum + r.unitsAvailable, 0);
    const hasVerifiedAny = inv.some((r) => r.status === 'verified');

    return {
      ...target,
      isRegistered: true,
      registeredBankId: bank.id,
      phone: target.phone || bank.phone,
      inventoryState: hasVerifiedAny ? 'verified' : 'unavailable',
      inventory: inv,
      lastInventoryUpdatedAt: lastUpdated,
      hasCompatibleVerifiedStock: compatibleUnits > 0,
      compatibleUnitsAvailable: compatibleUnits,
    };
  };

  const merged = facilities.map((facility) => {
    const byId = bankByPlaceId.get(facility.placeId);
    if (byId) return attachInventory(facility, byId);

    // Fallback coordinate proximity match for registered banks without a stored place_id
    const nearBank = unmatchedBanks.find(
      (b) => !matchedBankIds.has(b.id) && haversineDistanceKm(facility.coords, { lat: b.lat, lng: b.lng }) < 0.08,
    );
    if (nearBank) return attachInventory(facility, nearBank);

    return facility;
  });

  // Also include registered BloodLink blood banks not returned by Places
  for (const b of banks) {
    if (matchedBankIds.has(b.id)) continue;
    const coords = { lat: b.lat, lng: b.lng };
    const dist = haversineDistanceKm(origin, coords);
    if (dist > radiusKm * 1.25) continue;

    const synthetic: DiscoveredFacility = {
      id: `registered-${b.id}`,
      placeId: b.google_place_id || `registered-${b.id}`,
      name: b.name,
      kind: 'blood_bank',
      coords,
      address: b.address,
      city: b.city,
      country: b.country,
      phone: b.phone,
      website: null,
      googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${b.lat},${b.lng}`,
      openingHours: [],
      openNow: null,
      businessStatus: 'OPERATIONAL',
      types: ['blood_bank'],
      distanceKm: dist,
      distanceSource: 'haversine',
      durationSeconds: null,
      durationText: null,
      isRegistered: true,
      registeredBankId: b.id,
      inventoryState: 'unavailable',
      inventory: [],
      lastInventoryUpdatedAt: b.updated_at,
      hasCompatibleVerifiedStock: false,
      compatibleUnitsAvailable: 0,
    };
    merged.push(attachInventory(synthetic, b));
  }

  return merged;
}

/**
 * Smart ranking:
 * 1. Verified compatible blood stock available
 * 2. Estimated driving travel time (Routes API)
 * 3. Distance
 */
export function sortFacilitiesSmart(facilities: DiscoveredFacility[]): DiscoveredFacility[] {
  return [...facilities].sort((a, b) => {
    if (a.hasCompatibleVerifiedStock !== b.hasCompatibleVerifiedStock) {
      return a.hasCompatibleVerifiedStock ? -1 : 1;
    }
    const aDur = a.durationSeconds ?? Number.POSITIVE_INFINITY;
    const bDur = b.durationSeconds ?? Number.POSITIVE_INFINITY;
    if (aDur !== bDur) {
      return aDur - bDur;
    }
    return a.distanceKm - b.distanceKm;
  });
}
