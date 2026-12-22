import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { BLOOD_GROUPS, haversineDistanceKm } from '../services/compatibility.js';
import {
  SUPPORTED_COMPONENTS,
  fetchAuthorizedBloodStock,
  getStockProviderStatus,
  isStockFresh,
} from '../services/eraktkosh.js';
import { discoverNearbyFacilities } from '../services/googlePlaces.js';

export const ALL_INDIA_STATES_UTS = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
] as const;

export const MATRIX_COMPONENTS = [
  'Whole Blood',
  'Packed Red Blood Cells (PRBC)',
  'Fresh Frozen Plasma (FFP)',
  'Platelets',
  'Plasma',
  'Cryoprecipitate',
] as const;

export const MATRIX_BLOOD_COLUMNS = [
  'A+Ve',
  'A-Ve',
  'B+Ve',
  'B-Ve',
  'O+Ve',
  'O-Ve',
  'AB+Ve',
  'AB-Ve',
  'Oh+VE',
  'Oh-VE',
] as const;

export type MatrixBloodCol = (typeof MATRIX_BLOOD_COLUMNS)[number];

function mapGroupToCol(bg: string): MatrixBloodCol | null {
  const m: Record<string, MatrixBloodCol> = {
    'A+': 'A+Ve',
    'A-': 'A-Ve',
    'B+': 'B+Ve',
    'B-': 'B-Ve',
    'O+': 'O+Ve',
    'O-': 'O-Ve',
    'AB+': 'AB+Ve',
    'AB-': 'AB-Ve',
    'Oh+': 'Oh+VE',
    'Oh-': 'Oh-VE',
  };
  return m[bg] ?? null;
}

function normalizeComponentLabel(raw: string): string {
  const low = raw.trim().toLowerCase();
  if (low === 'prbc' || low.includes('packed red')) return 'Packed Red Blood Cells (PRBC)';
  if (low === 'ffp' || low.includes('fresh frozen')) return 'Fresh Frozen Plasma (FFP)';
  if (low === 'whole blood') return 'Whole Blood';
  if (low === 'platelets') return 'Platelets';
  if (low === 'plasma') return 'Plasma';
  if (low === 'cryoprecipitate') return 'Cryoprecipitate';
  return raw;
}

function emptyMatrixRow(component: string): {
  component: string;
  units: Record<MatrixBloodCol, number | null>;
} {
  return {
    component,
    units: {
      'A+Ve': null,
      'A-Ve': null,
      'B+Ve': null,
      'B-Ve': null,
      'O+Ve': null,
      'O-Ve': null,
      'AB+Ve': null,
      'AB-Ve': null,
      'Oh+VE': null,
      'Oh-VE': null,
    },
  };
}

export const bloodAvailabilityModuleRouter = Router();

const searchSchema = z.object({
  service: z.string().trim().default('Blood Availability'),
  state: z.string().trim().max(120).optional(),
  district: z.string().trim().max(120).optional(),
  bloodCentre: z.string().trim().max(180).optional(),
  bloodGroup: z.string().trim().max(12).default('All'),
  component: z.string().trim().max(80).default('All'),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  radiusKm: z.number().finite().min(1).max(200).default(50),
  sortBy: z.enum(['nearest', 'name']).default('nearest'),
});

bloodAvailabilityModuleRouter.post('/search', async (req, res, next) => {
  try {
    const parsed = searchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid blood availability search filters.' });
      return;
    }
    const d = parsed.data;
    const stateLow = (d.state || '').toLowerCase();
    const distLow = (d.district || '').toLowerCase();
    const centreLow = (d.bloodCentre || '').toLowerCase();
    const bgTarget = d.bloodGroup !== 'All' && (BLOOD_GROUPS as readonly string[]).includes(d.bloodGroup)
      ? d.bloodGroup
      : null;
    const compTarget = d.component !== 'All' ? normalizeComponentLabel(d.component) : null;

    // Resolve coordinates if State / District selected without GPS
    let originLat = d.lat ?? null;
    let originLng = d.lng ?? null;
    if ((originLat === null || originLng === null) && (d.district || d.state)) {
      const place = [d.district, d.state, 'India'].filter(Boolean).join(', ');
      try {
        if (hasGoogleMapsServerKey()) {
          const gr = await fetch(
            `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(place)}&key=${encodeURIComponent(env.googleMapsServerApiKey)}`,
            { signal: AbortSignal.timeout(7000) },
          );
          const gd = (await gr.json()) as { results?: Array<{ geometry?: { location?: { lat: number; lng: number } } }> };
          const loc = gd.results?.[0]?.geometry?.location;
          if (loc) {
            originLat = loc.lat;
            originLng = loc.lng;
          }
        } else {
          const nr = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
            {
              headers: { 'User-Agent': 'BloodBee-AvailabilityModule/1.0' },
              signal: AbortSignal.timeout(7000),
            },
          );
          if (nr.ok) {
            const rows = (await nr.json()) as Array<{ lat?: string; lon?: string }>;
            if (rows[0]?.lat && rows[0]?.lon) {
              originLat = Number(rows[0].lat);
              originLng = Number(rows[0].lon);
            }
          }
        }
      } catch {
        // Leave null cleanly
      }
    }
    const origin = originLat !== null && originLng !== null ? { lat: originLat, lng: originLng } : null;

    interface CentreRecord {
      id: string;
      name: string;
      address: string;
      state: string | null;
      district: string | null;
      city: string | null;
      category: string;
      centreType: string;
      phone: string | null;
      email: string | null;
      lat: number;
      lng: number;
      distanceKm: number | null;
      availabilitySummary: string;
      totalMatchingUnits: number | null;
      lastUpdatedAt: string | null;
      dataSource: string;
      verificationStatus: 'Verified Live' | 'Registered / Manual' | 'Unverified Directory';
      stockMatrix: Array<{
        component: string;
        units: Record<MatrixBloodCol, number | null>;
      }>;
    }

    const byId = new Map<string, CentreRecord>();

    // 1. Authorized e-RaktKosh / UHI live stock (ONLY when credentials are configured)
    if (origin && bgTarget && compTarget) {
      const apiComp =
        compTarget === 'Packed Red Blood Cells (PRBC)'
          ? 'PRBC'
          : compTarget === 'Fresh Frozen Plasma (FFP)'
            ? 'FFP'
            : (SUPPORTED_COMPONENTS as readonly string[]).includes(compTarget)
              ? (compTarget as (typeof SUPPORTED_COMPONENTS)[number])
              : null;
      if (apiComp) {
        const live = await fetchAuthorizedBloodStock({
          lat: origin.lat,
          lng: origin.lng,
          radiusKm: d.radiusKm,
          bloodGroup: bgTarget as (typeof BLOOD_GROUPS)[number],
          component: apiComp,
        });
        for (const r of live.records) {
          const row = emptyMatrixRow(compTarget);
          const col = mapGroupToCol(bgTarget);
          if (col) row.units[col] = r.availableUnits;
          byId.set(`ext:${r.externalId}`, {
            id: `ext:${r.externalId}`,
            name: r.name,
            address: r.address,
            state: d.state || null,
            district: d.district || null,
            city: r.city,
            category: 'Authorized Registry',
            centreType: r.name.toLowerCase().includes('storage') ? 'Blood Storage Centre' : 'Blood Bank',
            phone: r.phone,
            email: null,
            lat: r.lat,
            lng: r.lng,
            distanceKm: Number(haversineDistanceKm(origin, { lat: r.lat, lng: r.lng }).toFixed(2)),
            availabilitySummary:
              r.availableUnits !== null ? `${bgTarget}: ${r.availableUnits} u (${compTarget})` : 'Unavailable',
            totalMatchingUnits: r.availableUnits,
            lastUpdatedAt: r.lastStockUpdatedAt,
            dataSource: r.source,
            verificationStatus: r.verified && isStockFresh(r.lastStockUpdatedAt) ? 'Verified Live' : 'Unverified Directory',
            stockMatrix: [row],
          });
        }
      }
    }

    // 2. Registered PostgreSQL blood_banks + full component × blood-group inventory matrix
    try {
      const dbBanks = await query<{
        id: string;
        name: string;
        address: string;
        state: string | null;
        district: string | null;
        city: string | null;
        category: string | null;
        centre_type: string | null;
        phone: string | null;
        email: string | null;
        lat: number;
        lng: number;
        verified: boolean;
        updated_at: string;
      }>(
        `SELECT id, name, address, state, district, city, category, centre_type, phone, email, lat, lng, verified, updated_at::text
         FROM blood_banks`,
      );
      const dbBatches = await query<{
        blood_bank_id: string;
        blood_group: string;
        component_type: string;
        units: string;
        last_updated: string;
      }>(
        `SELECT blood_bank_id, blood_group, component_type,
                SUM(units_available)::text AS units,
                MAX(updated_at)::text AS last_updated
         FROM blood_inventory_batches
         WHERE expiry_date > CURRENT_DATE AND status = 'available'
         GROUP BY blood_bank_id, blood_group, component_type`,
      );

      const batchMap = new Map<string, typeof dbBatches.rows>();
      for (const b of dbBatches.rows) {
        const list = batchMap.get(b.blood_bank_id) ?? [];
        list.push(b);
        batchMap.set(b.blood_bank_id, list);
      }

      for (const bb of dbBanks.rows) {
        const bRows = batchMap.get(bb.id) ?? [];
        const matrixByComp = new Map<string, { component: string; units: Record<MatrixBloodCol, number | null> }>();
        for (const cName of MATRIX_COMPONENTS) {
          matrixByComp.set(cName, emptyMatrixRow(cName));
        }

        let totalMatch = 0;
        let hasAnyMatch = false;
        let latestTs: string | null = null;
        const summaryParts: string[] = [];

        for (const br of bRows) {
          const normComp = normalizeComponentLabel(br.component_type);
          const col = mapGroupToCol(br.blood_group);
          const u = Number(br.units);
          if (col) {
            const mRow = matrixByComp.get(normComp) ?? emptyMatrixRow(normComp);
            mRow.units[col] = u;
            matrixByComp.set(normComp, mRow);
          }
          if (br.last_updated && (!latestTs || br.last_updated > latestTs)) latestTs = br.last_updated;

          const bgOk = !bgTarget || br.blood_group === bgTarget;
          const compOk = !compTarget || normComp === compTarget;
          if (bgOk && compOk) {
            hasAnyMatch = true;
            totalMatch += u;
            if (u > 0) summaryParts.push(`${br.blood_group}: ${u}`);
          }
        }

        const filteredMatrix = Array.from(matrixByComp.values()).filter((m) =>
          compTarget ? m.component === compTarget : true,
        );

        byId.set(`db:${bb.id}`, {
          id: bb.id,
          name: bb.name,
          address: bb.address,
          state: bb.state,
          district: bb.district,
          city: bb.city,
          category: bb.category || 'Registered Facility',
          centreType: bb.centre_type || 'Blood Bank',
          phone: bb.phone,
          email: bb.email,
          lat: bb.lat,
          lng: bb.lng,
          distanceKm: origin ? Number(haversineDistanceKm(origin, { lat: bb.lat, lng: bb.lng }).toFixed(2)) : null,
          availabilitySummary: summaryParts.length > 0 ? summaryParts.slice(0, 6).join(', ') : (hasAnyMatch ? '0 units' : 'Stock not updated'),
          totalMatchingUnits: hasAnyMatch ? totalMatch : null,
          lastUpdatedAt: latestTs || bb.updated_at,
          dataSource: 'lifelink_db',
          verificationStatus: bb.verified && latestTs ? 'Registered / Manual' : 'Unverified Directory',
          stockMatrix: filteredMatrix,
        });
      }
    } catch {
      // DB offline — never invent records
    }

    // 3. Google Places real directory fallback (strictly unverified, dash matrix!)
    if (origin && hasGoogleMapsServerKey()) {
      try {
        const gp = await discoverNearbyFacilities(origin.lat, origin.lng, Math.min(50, d.radiusKm), false);
        for (const f of gp.facilities) {
          const key = `gp:${f.placeId}`;
          if (byId.has(key)) continue;
          const emptyRows = (compTarget ? [compTarget] : [...MATRIX_COMPONENTS]).map((c) => emptyMatrixRow(c));
          byId.set(key, {
            id: f.placeId,
            name: f.name,
            address: f.address || 'Address unavailable',
            state: d.state || null,
            district: d.district || null,
            city: f.city,
            category: 'Not Listed',
            centreType: f.kind === 'hospital' ? 'Blood Storage Centre' : 'Blood Bank',
            phone: f.phone,
            email: null,
            lat: f.coords.lat,
            lng: f.coords.lng,
            distanceKm: Number(haversineDistanceKm(origin, f.coords).toFixed(2)),
            availabilitySummary: 'Live stock unavailable',
            totalMatchingUnits: null,
            lastUpdatedAt: null,
            dataSource: 'google_places',
            verificationStatus: 'Unverified Directory',
            stockMatrix: emptyRows,
          });
        }
      } catch {
        // Non-fatal
      }
    }

    // Combined AND filtering across State, District, Blood Centre name, Blood Group, and Component
    const filtered = Array.from(byId.values()).filter((c) => {
      if (stateLow && c.state && !c.state.toLowerCase().includes(stateLow)) return false;
      if (distLow && c.district && !c.district.toLowerCase().includes(distLow)) return false;
      if (centreLow && !`${c.name} ${c.address} ${c.city || ''}`.toLowerCase().includes(centreLow)) return false;
      if (bgTarget && c.totalMatchingUnits === 0 && c.verificationStatus !== 'Unverified Directory') {
        // Keep unverified directory entries visible transparently, exclude confirmed 0 only?
        // Actually keep all matching facilities so users see explicit "0" stock rather than wondering where a centre went.
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (d.sortBy === 'name') return a.name.localeCompare(b.name);
      return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
    });

    res.json({
      service: d.service,
      resolvedOrigin: origin,
      fetchedAt: new Date().toISOString(),
      stockProvider: getStockProviderStatus(),
      columns: MATRIX_BLOOD_COLUMNS,
      total: filtered.length,
      centres: filtered,
    });
  } catch (err) {
    next(err);
  }
});
