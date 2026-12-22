import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { query } from '../db/pool.js';
import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';
import { BLOODBEE_COMPONENTS, BLOOD_GROUPS, haversineDistanceKm } from '../services/compatibility.js';
import {
  SUPPORTED_COMPONENTS,
  fetchAuthorizedBloodStock,
  getStockProviderStatus,
  isStockFresh,
} from '../services/eraktkosh.js';
import { discoverNearbyFacilities } from '../services/googlePlaces.js';

export const INDIA_STATE_DISTRICTS: Record<string, string[]> = {
  'Andhra Pradesh': ['Anantapur', 'Chittoor', 'East Godavari', 'Guntur', 'Kadapa', 'Krishna', 'Kurnool', 'Nellore', 'Prakasam', 'Srikakulam', 'Tirupati', 'Visakhapatnam', 'Vizianagaram', 'West Godavari'],
  'Assam': ['Cachar', 'Dibrugarh', 'Jorhat', 'Kamrup Metropolitan', 'Nagaon', 'Sonitpur'],
  'Bihar': ['Bhagalpur', 'Darbhanga', 'Gaya', 'Muzaffarpur', 'Patna', 'Purnia'],
  'Chhattisgarh': ['Bilaspur', 'Durg', 'Korba', 'Raipur', 'Rajnandgaon'],
  'Delhi': ['Central Delhi', 'East Delhi', 'New Delhi', 'North Delhi', 'South Delhi', 'West Delhi'],
  'Goa': ['North Goa', 'South Goa'],
  'Gujarat': ['Ahmedabad', 'Bhavnagar', 'Gandhinagar', 'Jamnagar', 'Rajkot', 'Surat', 'Vadodara'],
  'Haryana': ['Ambala', 'Faridabad', 'Gurugram', 'Hisar', 'Karnal', 'Panipat', 'Rohtak'],
  'Himachal Pradesh': ['Kangra', 'Kullu', 'Mandi', 'Shimla', 'Solan'],
  'Jammu and Kashmir': ['Anantnag', 'Baramulla', 'Jammu', 'Srinagar'],
  'Jharkhand': ['Bokaro', 'Dhanbad', 'East Singhbhum', 'Ranchi'],
  'Karnataka': ['Belagavi', 'Bengaluru Rural', 'Bengaluru Urban', 'Dakshina Kannada', 'Dharwad', 'Kalaburagi', 'Mysuru', 'Shivamogga', 'Udupi'],
  'Kerala': ['Alappuzha', 'Ernakulam', 'Kannur', 'Kollam', 'Kottayam', 'Kozhikode', 'Malappuram', 'Palakkad', 'Thiruvananthapuram', 'Thrissur'],
  'Madhya Pradesh': ['Bhopal', 'Gwalior', 'Indore', 'Jabalpur', 'Rewa', 'Sagar', 'Ujjain'],
  'Maharashtra': ['Ahmednagar', 'Aurangabad', 'Kolhapur', 'Mumbai City', 'Mumbai Suburban', 'Nagpur', 'Nashik', 'Pune', 'Solapur', 'Thane'],
  'Odisha': ['Balasore', 'Cuttack', 'Ganjam', 'Khordha', 'Puri', 'Sambalpur', 'Sundargarh'],
  'Punjab': ['Amritsar', 'Bathinda', 'Jalandhar', 'Ludhiana', 'Patiala', 'SAS Nagar (Mohali)'],
  'Rajasthan': ['Ajmer', 'Alwar', 'Bikaner', 'Jaipur', 'Jodhpur', 'Kota', 'Udaipur'],
  'Tamil Nadu': ['Chennai', 'Coimbatore', 'Erode', 'Kanchipuram', 'Madurai', 'Salem', 'Thanjavur', 'Tiruchirappalli', 'Tirunelveli', 'Vellore'],
  'Telangana': ['Adilabad', 'Hyderabad', 'Karimnagar', 'Khammam', 'Medchal-Malkajgiri', 'Nalgonda', 'Nizamabad', 'Rangareddy', 'Warangal'],
  'Uttar Pradesh': ['Agra', 'Aligarh', 'Bareilly', 'Gautam Buddha Nagar', 'Ghaziabad', 'Gorakhpur', 'Kanpur Nagar', 'Lucknow', 'Meerut', 'Prayagraj', 'Varanasi'],
  'Uttarakhand': ['Dehradun', 'Haridwar', 'Nainital', 'Udham Singh Nagar'],
  'West Bengal': ['Darjeeling', 'Hooghly', 'Howrah', 'Kolkata', 'North 24 Parganas', 'Paschim Bardhaman', 'Siliguri'],
};

type AvailabilityColorStatus = 'confirmed' | 'limited' | 'unavailable' | 'unknown';
type DataTier = 'verified_live' | 'manual_updated' | 'directory_only';

function deriveStockStatus(
  units: number | null,
  hasVerifiedOrManual: boolean,
  lastUpdated: string | null,
): AvailabilityColorStatus {
  if (!hasVerifiedOrManual || units === null || !isStockFresh(lastUpdated)) {
    return 'unknown';
  }
  if (units <= 0) return 'unavailable';
  if (units <= 4) return 'limited';
  return 'confirmed';
}

export function createAvailabilityDashboardRouter(io: SocketIOServer) {
  const router = Router();

  // State & District metadata catalog for cascading filters
  router.get('/states', (_req, res) => {
    res.json({
      states: Object.keys(INDIA_STATE_DISTRICTS),
      districtsByState: INDIA_STATE_DISTRICTS,
      stockProvider: getStockProviderStatus(),
      referencePortal: 'https://eraktkosh.mohfw.gov.in/eraktkoshPortal/#/publicPages/bloodAvailabilitySearch',
    });
  });

  const searchSchema = z.object({
    patientName: z.string().trim().max(160).optional(),
    state: z.string().trim().max(120).optional(),
    district: z.string().trim().max(120).optional(),
    city: z.string().trim().max(120).optional(),
    bloodGroup: z.string().trim().max(10).default('ALL'),
    component: z.string().trim().max(40).default('ALL'),
    unitsRequired: z.number().int().min(1).max(50).default(1),
    minUnits: z.number().int().min(0).max(50).default(0),
    sortBy: z.enum(['nearest', 'highest_stock']).default('nearest'),
    query: z.string().trim().max(180).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
    radiusKm: z.number().finite().min(1).max(200).default(25),
  });

  router.post('/search', async (req, res, next) => {
    try {
      const parsed = searchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid availability dashboard search filters.' });
        return;
      }
      const d = parsed.data;
      const bgFilter =
        d.bloodGroup !== 'ALL' && (BLOOD_GROUPS as readonly string[]).includes(d.bloodGroup)
          ? (d.bloodGroup as (typeof BLOOD_GROUPS)[number])
          : null;
      const compFilter =
        d.component !== 'ALL' && (BLOODBEE_COMPONENTS as readonly string[]).includes(d.component)
          ? d.component
          : null;
      const qLower = (d.query || '').toLowerCase();
      const stateLower = (d.state || '').toLowerCase();
      const districtLower = (d.district || '').toLowerCase();
      const cityLower = (d.city || '').toLowerCase();

      // Determine search coordinates (from caller or geocoding when state/district/city provided)
      let searchLat = d.lat ?? null;
      let searchLng = d.lng ?? null;
      if ((searchLat === null || searchLng === null) && (d.city || d.district || d.state)) {
        const placeText = [d.city, d.district, d.state, 'India'].filter(Boolean).join(', ');
        try {
          if (hasGoogleMapsServerKey()) {
            const gRes = await fetch(
              `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(placeText)}&key=${encodeURIComponent(env.googleMapsServerApiKey)}`,
              { signal: AbortSignal.timeout(7000) },
            );
            const gData = (await gRes.json()) as {
              results?: Array<{ geometry?: { location?: { lat: number; lng: number } } }>;
            };
            const loc = gData.results?.[0]?.geometry?.location;
            if (loc) {
              searchLat = loc.lat;
              searchLng = loc.lng;
            }
          } else {
            const nRes = await fetch(
              `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(placeText)}`,
              {
                headers: { 'User-Agent': 'BloodBee-AvailabilityDashboard/1.0' },
                signal: AbortSignal.timeout(7000),
              },
            );
            if (nRes.ok) {
              const rows = (await nRes.json()) as Array<{ lat?: string; lon?: string }>;
              if (rows[0]?.lat && rows[0]?.lon) {
                searchLat = Number(rows[0].lat);
                searchLng = Number(rows[0].lon);
              }
            }
          }
        } catch {
          // Leave coords null cleanly
        }
      }

      const origin =
        searchLat !== null && searchLng !== null ? { lat: searchLat, lng: searchLng } : null;

      interface DashboardEntry {
        id: string;
        name: string;
        organizationName: string | null;
        facilityType: 'blood_bank' | 'hospital';
        address: string;
        state: string | null;
        district: string | null;
        city: string | null;
        phone: string | null;
        email: string | null;
        licenseNumber: string | null;
        operatingHours: string | null;
        isOpenVerified: boolean | null;
        lat: number;
        lng: number;
        distanceKm: number | null;
        dataTier: DataTier;
        dataSource: string;
        verified: boolean;
        statusColor: AvailabilityColorStatus;
        totalMatchingUnits: number | null;
        availableBloodGroups: Array<{
          bloodGroup: string;
          component: string;
          units: number;
          statusColor: AvailabilityColorStatus;
          lastUpdated: string | null;
        }>;
        lowStockGroups: string[];
        lastUpdatedAt: string | null;
      }

      const map = new Map<string, DashboardEntry>();

      // 1. Authorized e-RaktKosh / UHI live stock (ONLY when credentials are configured)
      if (origin && bgFilter && compFilter) {
        const extComp =
          compFilter === 'Plasma'
            ? 'FFP'
            : (SUPPORTED_COMPONENTS as readonly string[]).includes(compFilter)
              ? (compFilter as (typeof SUPPORTED_COMPONENTS)[number])
              : null;
        if (extComp) {
          const liveRes = await fetchAuthorizedBloodStock({
            lat: origin.lat,
            lng: origin.lng,
            radiusKm: d.radiusKm,
            bloodGroup: bgFilter,
            component: extComp,
          });
          for (const r of liveRes.records) {
            const dist = Number(haversineDistanceKm(origin, { lat: r.lat, lng: r.lng }).toFixed(2));
            const sColor = deriveStockStatus(r.availableUnits, r.verified, r.lastStockUpdatedAt);
            map.set(`live:${r.externalId}`, {
              id: `live:${r.externalId}`,
              name: r.name,
              organizationName: null,
              facilityType: r.name.toLowerCase().includes('blood bank') ? 'blood_bank' : 'hospital',
              address: r.address,
              state: d.state || null,
              district: d.district || null,
              city: r.city,
              phone: r.phone,
              email: null,
              licenseNumber: null,
              operatingHours: null,
              isOpenVerified: null,
              lat: r.lat,
              lng: r.lng,
              distanceKm: dist,
              dataTier: 'verified_live',
              dataSource: r.source,
              verified: r.verified,
              statusColor: sColor,
              totalMatchingUnits: r.availableUnits,
              availableBloodGroups:
                r.availableUnits !== null
                  ? [
                      {
                        bloodGroup: bgFilter,
                        component: compFilter,
                        units: r.availableUnits,
                        statusColor: sColor,
                        lastUpdated: r.lastStockUpdatedAt,
                      },
                    ]
                  : [],
              lowStockGroups: r.availableUnits !== null && r.availableUnits > 0 && r.availableUnits <= 4 ? [bgFilter] : [],
              lastUpdatedAt: r.lastStockUpdatedAt,
            });
          }
        }
      }

      // 2. Registered PostgreSQL blood_banks + dynamic inventory batches
      try {
        const dbBanks = await query<{
          id: string;
          name: string;
          organization_name: string | null;
          address: string;
          state: string | null;
          district: string | null;
          city: string | null;
          phone: string | null;
          email: string | null;
          license_number: string | null;
          operating_hours: string | null;
          is_open_verified: boolean | null;
          data_tier: DataTier | null;
          lat: number;
          lng: number;
          verified: boolean;
          updated_at: string;
        }>(
          `SELECT id, name, organization_name, address, state, district, city, phone, email,
                  license_number, operating_hours, is_open_verified, data_tier, lat, lng,
                  verified, updated_at::text
           FROM blood_banks`,
        );

        const batchRows = await query<{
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

        const batchesByBank = new Map<string, typeof batchRows.rows>();
        for (const b of batchRows.rows) {
          const arr = batchesByBank.get(b.blood_bank_id) ?? [];
          arr.push(b);
          batchesByBank.set(b.blood_bank_id, arr);
        }

        for (const bb of dbBanks.rows) {
          const bBatches = (batchesByBank.get(bb.id) ?? []).filter((b) => {
            if (bgFilter && b.blood_group !== bgFilter) return false;
            if (compFilter && b.component_type !== compFilter) return false;
            return true;
          });
          const latestTs = bBatches
            .map((b) => b.last_updated)
            .sort()
            .slice(-1)[0] ?? null;
          const totalUnits = bBatches.length > 0 ? bBatches.reduce((sum, x) => sum + Number(x.units), 0) : null;
          const tier: DataTier = bb.data_tier || (latestTs ? 'manual_updated' : 'directory_only');
          const statusColor = deriveStockStatus(totalUnits, Boolean(latestTs), latestTs);
          const lowStock = bBatches
            .filter((b) => Number(b.units) > 0 && Number(b.units) <= 4)
            .map((b) => b.blood_group);

          map.set(`db:${bb.id}`, {
            id: bb.id,
            name: bb.name,
            organizationName: bb.organization_name,
            facilityType: 'blood_bank',
            address: bb.address,
            state: bb.state,
            district: bb.district,
            city: bb.city,
            phone: bb.phone,
            email: bb.email,
            licenseNumber: bb.license_number,
            operatingHours: bb.operating_hours,
            isOpenVerified: bb.is_open_verified,
            lat: bb.lat,
            lng: bb.lng,
            distanceKm: origin ? Number(haversineDistanceKm(origin, { lat: bb.lat, lng: bb.lng }).toFixed(2)) : null,
            dataTier: tier,
            dataSource: 'lifelink_db',
            verified: bb.verified,
            statusColor,
            totalMatchingUnits: totalUnits,
            availableBloodGroups: bBatches.map((b) => {
              const u = Number(b.units);
              return {
                bloodGroup: b.blood_group,
                component: b.component_type,
                units: u,
                statusColor: deriveStockStatus(u, true, b.last_updated),
                lastUpdated: b.last_updated,
              };
            }),
            lowStockGroups: Array.from(new Set(lowStock)),
            lastUpdatedAt: latestTs || bb.updated_at,
          });
        }
      } catch {
        // DB offline — report honestly without fake records
      }

      // 3. Real Google Places directory fallback (honestly marked directory_only / unknown stock)
      if (origin && hasGoogleMapsServerKey()) {
        try {
          const gp = await discoverNearbyFacilities(origin.lat, origin.lng, Math.min(50, d.radiusKm), false);
          for (const f of gp.facilities) {
            const key = `gp:${f.placeId}`;
            if (map.has(key)) continue;
            map.set(key, {
              id: f.placeId,
              name: f.name,
              organizationName: null,
              facilityType: f.kind === 'hospital' ? 'hospital' : 'blood_bank',
              address: f.address || 'Address unavailable',
              state: d.state || null,
              district: d.district || null,
              city: f.city,
              phone: f.phone,
              email: null,
              licenseNumber: null,
              operatingHours: f.openingHours.length ? f.openingHours[0] : null,
              isOpenVerified: typeof f.openNow === 'boolean' ? f.openNow : null,
              lat: f.coords.lat,
              lng: f.coords.lng,
              distanceKm: Number(haversineDistanceKm(origin, f.coords).toFixed(2)),
              dataTier: 'directory_only',
              dataSource: 'google_places',
              verified: false,
              statusColor: 'unknown',
              totalMatchingUnits: null,
              availableBloodGroups: [],
              lowStockGroups: [],
              lastUpdatedAt: null,
            });
          }
        } catch {
          // Non-fatal
        }
      }

      // Apply State / District / City / Radius / MinUnits / Name filters
      const unitsReq = d.unitsRequired ?? 1;
      let results = Array.from(map.values())
        .map((item) => {
          if (item.totalMatchingUnits !== null && item.statusColor !== 'unknown') {
            const refined: AvailabilityColorStatus =
              item.totalMatchingUnits <= 0
                ? 'unavailable'
                : item.totalMatchingUnits >= unitsReq
                  ? 'confirmed'
                  : 'limited';
            return { ...item, statusColor: refined };
          }
          return item;
        })
        .filter((item) => {
          if (stateLower && item.state && !item.state.toLowerCase().includes(stateLower)) return false;
          if (districtLower && item.district && !item.district.toLowerCase().includes(districtLower)) return false;
          if (cityLower && !(item.city || item.address).toLowerCase().includes(cityLower)) return false;
          if (qLower && !`${item.name} ${item.organizationName || ''} ${item.address}`.toLowerCase().includes(qLower)) {
            return false;
          }
          if (origin && item.distanceKm !== null && item.distanceKm > d.radiusKm) return false;
          if (d.minUnits > 0 && (item.totalMatchingUnits === null || item.totalMatchingUnits < d.minUnits)) {
            return false;
          }
          return true;
        });

      const statusRank: Record<AvailabilityColorStatus, number> = {
        confirmed: 0,
        limited: 1,
        unavailable: 2,
        unknown: 3,
      };
      results.sort((a, b) => {
        if (d.sortBy === 'highest_stock') {
          const ua = a.totalMatchingUnits ?? -1;
          const ub = b.totalMatchingUnits ?? -1;
          if (ua !== ub) return ub - ua;
          return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
        }
        const sr = statusRank[a.statusColor] - statusRank[b.statusColor];
        if (sr !== 0) return sr;
        return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
      });

      res.json({
        resolvedOrigin: origin,
        unitsRequired: unitsReq,
        radiusKm: d.radiusKm,
        sortBy: d.sortBy,
        fetchedAt: new Date().toISOString(),
        stockProvider: getStockProviderStatus(),
        referencePortal: 'https://eraktkosh.mohfw.gov.in/eraktkoshPortal/#/publicPages/bloodAvailabilitySearch',
        summary: {
          total: results.length,
          confirmed: results.filter((r) => r.statusColor === 'confirmed').length,
          limited: results.filter((r) => r.statusColor === 'limited').length,
          unavailable: results.filter((r) => r.statusColor === 'unavailable').length,
          unknown: results.filter((r) => r.statusColor === 'unknown').length,
          lowStockAlerts: Array.from(new Set(results.flatMap((r) => r.lowStockGroups))),
        },
        bloodBanks: results,
      });
    } catch (err) {
      next(err);
    }
  });

  // Authorized blood bank / admin manual inventory update
  const invSchema = z.object({
    bloodGroup: z.enum(BLOOD_GROUPS),
    componentType: z.enum(['Whole Blood', 'PRBC', 'Platelets', 'Plasma']),
    unitsAvailable: z.number().int().min(0).max(500),
    collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });

  router.post(
    '/blood-banks/:id/inventory',
    requireAuth,
    requireRole('blood_bank', 'admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = invSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid inventory update payload.' });
          return;
        }
        const d = parsed.data;
        const today = new Date().toISOString().slice(0, 10);
        const defaultExp = new Date(Date.now() + 35 * 86400000).toISOString().slice(0, 10);
        const batchCode = `BB-${d.bloodGroup.replace('+', 'P').replace('-', 'N')}-${Date.now().toString(36).toUpperCase()}`;

        const inserted = await query(
          `INSERT INTO blood_inventory_batches
            (blood_bank_id, batch_code, blood_group, component_type, units_available, collection_date, expiry_date, verified_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, batch_code AS "batchCode", blood_group AS "bloodGroup",
                     component_type AS "componentType", units_available AS "unitsAvailable",
                     updated_at::text AS "updatedAt"`,
          [
            req.params.id,
            batchCode,
            d.bloodGroup,
            d.componentType,
            d.unitsAvailable,
            d.collectionDate ?? today,
            d.expiryDate ?? defaultExp,
            req.user!.sub,
          ],
        );

        await query(
          `UPDATE blood_banks SET data_tier = 'manual_updated', updated_at = NOW() WHERE id = $1`,
          [req.params.id],
        );

        await query(
          `INSERT INTO audit_logs (user_id, user_role, action, entity_type, entity_id, details)
           VALUES ($1,$2,'AVAILABILITY_DASHBOARD_STOCK_UPDATE','blood_inventory_batch',$3,$4::jsonb)`,
          [req.user!.sub, req.user!.role, inserted.rows[0].id, JSON.stringify(d)],
        );

        io.emit('inventory:updated', {
          bloodBankId: req.params.id,
          bloodGroup: d.bloodGroup,
          componentType: d.componentType,
          unitsAvailable: d.unitsAvailable,
          dataTier: 'manual_updated',
        });

        res.status(201).json({ record: inserted.rows[0], dataTier: 'manual_updated' });
      } catch (err) {
        next(err);
      }
    },
  );

  // Admin verification of registered blood bank & license number
  router.patch(
    '/blood-banks/:id/verify',
    requireAuth,
    requireRole('admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = z
          .object({
            verified: z.boolean(),
            licenseNumber: z.string().trim().max(120).optional(),
            organizationName: z.string().trim().max(200).optional(),
          })
          .safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid verification payload.' });
          return;
        }
        const updated = await query(
          `UPDATE blood_banks
           SET verified = $2,
               license_number = COALESCE($3, license_number),
               organization_name = COALESCE($4, organization_name),
               updated_at = NOW()
           WHERE id = $1
           RETURNING id, name, verified, license_number AS "licenseNumber", organization_name AS "organizationName"`,
          [
            req.params.id,
            parsed.data.verified,
            parsed.data.licenseNumber ?? null,
            parsed.data.organizationName ?? null,
          ],
        );
        if (updated.rows.length === 0) {
          res.status(404).json({ error: 'Blood bank not found.' });
          return;
        }
        await query(
          `INSERT INTO audit_logs (user_id, user_role, action, entity_type, entity_id, details)
           VALUES ($1,$2,'BLOOD_BANK_VERIFIED','blood_bank',$3,$4::jsonb)`,
          [req.user!.sub, req.user!.role, req.params.id, JSON.stringify(parsed.data)],
        );
        res.json({ bloodBank: updated.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
