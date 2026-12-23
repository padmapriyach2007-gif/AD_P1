import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BLOOD_GROUPS,
  BLOODBEE_REQUEST_STATUSES,
  generateBloodbeeCode,
  getCompatibleDonorGroups,
  getCompatibleDonorGroupsForComponent,
  getCompatibleRecipientGroups,
  haversineDistanceKm,
  isBloodGroup,
} from '../dist/services/compatibility.js';
import { sortFacilitiesSmart } from '../dist/services/matching.js';
import { generateApiKey, hashApiKey, verifyApiKey } from '../dist/middleware/security.js';
import { coarsenDonorCoords, isValidDeliveryTransition } from '../dist/services/privacy.js';
import { classifyTrafficLevel, decodePolyline } from '../dist/services/googleRoutes.js';
import { signAuthToken, verifyAuthToken } from '../dist/services/auth.js';
import {
  calculateEligibility,
  calculatePriorityScore,
  classifyStockLevel,
  detectDuplicateRequest,
  sortBatchesFEFO,
  suggestRedistributions,
} from '../dist/services/lifelink.js';
import {
  SUPPORTED_COMPONENTS,
  classifyAvailability,
  isStockFresh,
} from '../dist/services/eraktkosh.js';
import {
  classifySyncedAvailability,
  reconcileSnapshotRecords,
} from '../dist/services/inventorySyncEngine.js';
import {
  classifyGlobalFacility,
  classifyGlobalInventoryStatus,
  getCountryRegistryMetadata,
  isExcludedNonBloodFacility,
} from '../dist/services/globalFacilityVerification.js';

test('ABO/Rh compatibility matrix handles all 8 blood groups accurately', () => {
  assert.equal(BLOOD_GROUPS.length, 8);
  assert.equal(isBloodGroup('O-'), true);
  assert.equal(isBloodGroup('X+'), false);

  assert.deepEqual(getCompatibleDonorGroups('O-'), ['O-']);
  assert.deepEqual(getCompatibleDonorGroups('O+'), ['O-', 'O+']);
  assert.deepEqual(getCompatibleDonorGroups('A-'), ['O-', 'A-']);
  assert.deepEqual(getCompatibleDonorGroups('B+'), ['O-', 'O+', 'B-', 'B+']);
  assert.equal(getCompatibleDonorGroups('AB+').length, 8);
  assert.ok(getCompatibleDonorGroups('AB-').includes('O-'));
  assert.ok(!getCompatibleDonorGroups('AB-').includes('O+'));
});

test('Haversine computes accurate worldwide distances across continents', () => {
  // London to Paris (~343 km)
  const londonParis = haversineDistanceKm(
    { lat: 51.5074, lng: -0.1278 },
    { lat: 48.8566, lng: 2.3522 },
  );
  assert.ok(londonParis > 335 && londonParis < 355, `Expected ~343 km, got ${londonParis}`);

  // Tokyo to Yokohama (~28 km)
  const tokyoYokohama = haversineDistanceKm(
    { lat: 35.6762, lng: 139.6503 },
    { lat: 35.4437, lng: 139.638 },
  );
  assert.ok(tokyoYokohama > 24 && tokyoYokohama < 32, `Expected ~28 km, got ${tokyoYokohama}`);

  // New York to Boston (~306 km)
  const nyBoston = haversineDistanceKm(
    { lat: 40.7128, lng: -74.006 },
    { lat: 42.3601, lng: -71.0589 },
  );
  assert.ok(nyBoston > 295 && nyBoston < 318, `Expected ~306 km, got ${nyBoston}`);
});

test('Smart sorting prioritizes verified compatible stock, then travel time, then distance', () => {
  const base = {
    placeId: 'p',
    name: 'Facility',
    kind: 'blood_bank',
    coords: { lat: 0, lng: 0 },
    address: 'addr',
    city: null,
    country: null,
    phone: null,
    website: null,
    googleMapsUri: null,
    openingHours: [],
    openNow: null,
    businessStatus: null,
    types: [],
    distanceSource: 'routes_api',
    durationText: null,
    isRegistered: false,
    registeredBankId: null,
    inventoryState: 'not_registered',
    inventory: [],
    lastInventoryUpdatedAt: null,
    compatibleUnitsAvailable: 0,
  };

  const sorted = sortFacilitiesSmart([
    { ...base, id: 'near-unverified', distanceKm: 1.2, durationSeconds: 180, hasCompatibleVerifiedStock: false },
    { ...base, id: 'far-verified', distanceKm: 8.5, durationSeconds: 900, hasCompatibleVerifiedStock: true },
    { ...base, id: 'mid-unverified-faster', distanceKm: 3.1, durationSeconds: 120, hasCompatibleVerifiedStock: false },
    { ...base, id: 'no-eta-close', distanceKm: 0.9, durationSeconds: null, hasCompatibleVerifiedStock: false },
  ]);

  assert.deepEqual(
    sorted.map((f) => f.id),
    ['far-verified', 'mid-unverified-faster', 'near-unverified', 'no-eta-close'],
  );
});

test('Blood bank API key hashing and verification succeed and reject tampered keys', () => {
  const key = generateApiKey();
  assert.ok(key.startsWith('bl_live_'));
  const stored = hashApiKey(key);
  assert.equal(verifyApiKey(key, stored), true);
  assert.equal(verifyApiKey(`${key}x`, stored), false);
  assert.equal(verifyApiKey('wrong', stored), false);
});

test('Donor privacy masking coarsens exact coordinates and delivery status transitions are monotonic', () => {
  const exact = { lat: 51.507351, lng: -0.127758 };
  const masked = coarsenDonorCoords(exact);
  assert.notEqual(masked.lat, exact.lat);
  assert.notEqual(masked.lng, exact.lng);
  assert.equal(masked.approxRadiusMeters, 1200);
  const deltaKm = haversineDistanceKm(exact, { lat: masked.lat, lng: masked.lng });
  assert.ok(deltaKm < 1.5, `Coarsened delta should stay local (~<1.5 km), got ${deltaKm}`);

  assert.equal(isValidDeliveryTransition('Accepted', 'Picked Up'), true);
  assert.equal(isValidDeliveryTransition('Picked Up', 'In Transit'), true);
  assert.equal(isValidDeliveryTransition('In Transit', 'Arrived'), true);
  assert.equal(isValidDeliveryTransition('Arrived', 'In Transit'), false);
  assert.equal(isValidDeliveryTransition('In Transit', 'Accepted'), false);
});

test('Google encoded polyline decoder and traffic level classifier work accurately', () => {
  // Standard Google polyline example: _p~iF~ps|U_ulLnnqC_mqNvxq`@
  const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0].lat - 38.5) < 0.01);
  assert.ok(Math.abs(pts[0].lng - -120.2) < 0.01);
  assert.ok(Math.abs(pts[2].lat - 43.252) < 0.01);

  assert.equal(classifyTrafficLevel(600, 580), 'NORMAL');
  assert.equal(classifyTrafficLevel(720, 600), 'MODERATE');
  assert.equal(classifyTrafficLevel(900, 600), 'HEAVY');
  assert.equal(classifyTrafficLevel(600, null), 'UNKNOWN');
});

test('JWT signing/verification, 90-day eligibility, priority scoring, FEFO, and duplicate detection work', () => {
  const token = signAuthToken({
    id: 'user-1',
    email: 'donor@example.org',
    fullName: 'Test Donor',
    role: 'donor',
  });
  const decoded = verifyAuthToken(token);
  assert.ok(decoded);
  assert.equal(decoded.role, 'donor');
  assert.equal(verifyAuthToken(`${token}tampered`), null);

  const now = new Date('2026-04-01T00:00:00Z');
  const eligReady = calculateEligibility('2026-01-01', 90, now);
  assert.equal(eligReady.eligible, true);
  assert.equal(eligReady.nextEligibleDate, '2026-04-01');

  const eligWait = calculateEligibility('2026-03-01', 90, now);
  assert.equal(eligWait.eligible, false);
  assert.ok(eligWait.daysRemaining > 50);

  assert.equal(classifyStockLevel(0), 'unavailable');
  assert.equal(classifyStockLevel(2), 'critical');
  assert.equal(classifyStockLevel(8), 'low');
  assert.equal(classifyStockLevel(15), 'sufficient');

  const prio = calculatePriorityScore({
    hospitalVerified: true,
    reportedUrgency: 'Critical',
    bloodGroup: 'O-',
    unitsNeeded: 4,
    availableStockUnits: 0,
    nearestBankDistanceKm: 18,
    acceptedDonors: 0,
  });
  assert.equal(prio.level, 'Critical');

  const batches = [
    { id: 'expired', bloodBankId: 'b1', bloodGroup: 'O-', componentType: 'Whole Blood', unitsAvailable: 5, collectionDate: '2026-01-01', expiryDate: '2026-02-01' },
    { id: 'later', bloodBankId: 'b1', bloodGroup: 'O-', componentType: 'Whole Blood', unitsAvailable: 20, collectionDate: '2026-03-10', expiryDate: '2026-04-25' },
    { id: 'soonest', bloodBankId: 'b2', bloodGroup: 'O-', componentType: 'Whole Blood', unitsAvailable: 2, collectionDate: '2026-03-01', expiryDate: '2026-04-05' },
  ];
  const fefo = sortBatchesFEFO(batches, false, now);
  assert.deepEqual(fefo.map((b) => b.id), ['soonest', 'later']);

  const suggestions = suggestRedistributions(batches, now);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].fromBankId, 'b1');
  assert.equal(suggestions[0].toBankId, 'b2');

  const dup = detectDuplicateRequest(
    { bloodGroup: 'O-', hospitalName: 'City Hospital', lat: 17.4, lng: 78.4, createdAtMs: now.getTime() },
    [{ id: 'req-1', bloodGroup: 'O-', hospitalName: 'city hospital', lat: 17.4001, lng: 78.4001, createdAt: '2026-03-31T23:00:00Z', status: 'Active' }],
  );
  assert.equal(dup, 'req-1');
});

test('Real stock availability strictly enforces freshness, zero vs unavailable, and 5 components', () => {
  assert.deepEqual(SUPPORTED_COMPONENTS, [
    'Whole Blood',
    'PRBC',
    'Platelets',
    'FFP',
    'Cryoprecipitate',
  ]);
  const now = Date.parse('2026-12-21T12:00:00Z');
  const fresh = '2026-12-21T11:30:00Z';
  const stale = '2026-12-21T06:00:00Z';

  assert.equal(isStockFresh(fresh, 120, now), true);
  assert.equal(isStockFresh(stale, 120, now), false);
  assert.equal(isStockFresh(null, 120, now), false);

  assert.equal(classifyAvailability(5, 2, true, fresh, 120, now), 'Available');
  assert.equal(classifyAvailability(1, 2, true, fresh, 120, now), 'Partially Available');
  assert.equal(classifyAvailability(0, 2, true, fresh, 120, now), 'Unavailable');
  assert.equal(classifyAvailability(null, 2, false, fresh, 120, now), 'Unverified');
  assert.equal(classifyAvailability(10, 2, true, stale, 120, now), 'Unverified');
});

test('Component-specific compatibility uses reverse ABO rules for Plasma/FFP and supports all 8 Bloodbee statuses', () => {
  const rbcONeg = getCompatibleDonorGroupsForComponent('O-', 'PRBC');
  assert.deepEqual(rbcONeg.groups, ['O-']);

  const plasmaONeg = getCompatibleDonorGroupsForComponent('O-', 'Plasma');
  assert.equal(plasmaONeg.groups.length, 8);

  const plasmaAB = getCompatibleDonorGroupsForComponent('AB+', 'FFP');
  assert.deepEqual(plasmaAB.groups, ['AB-', 'AB+']);

  assert.deepEqual(getCompatibleRecipientGroups('AB-', 'Plasma').length, 8);
  assert.deepEqual(getCompatibleRecipientGroups('O-', 'PRBC').length, 8);
  assert.equal(BLOODBEE_REQUEST_STATUSES.length, 8);
  assert.ok(generateBloodbeeCode('BB-REQ').startsWith('BB-REQ-'));
  assert.ok(generateBloodbeeCode('BB-DNR').startsWith('BB-DNR-'));
});

test('Automatic inventory sync replaces snapshots authoritatively, skips unchanged, and flags multi-source conflicts', () => {
  const t1 = '2026-12-23T10:00:00Z';
  const t2 = '2026-12-23T10:15:00Z';
  const base = {
    sourceName: 'eraktkosh',
    externalBankId: 'bank-101',
    bankName: 'City Central Blood Bank',
    address: 'Main Rd',
    city: 'Guntur',
    state: 'Andhra Pradesh',
    lat: 16.3,
    lng: 80.4,
    phone: '0863-2222222',
    componentType: 'PRBC',
    sourceReportedStatus: 'Available',
    sourceUpdatedAt: t1,
    verified: true,
  };

  // Step 1: Initial official snapshot (A+ 12, B+ 8, O+ 15)
  const initialMap = new Map();
  const r1 = reconcileSnapshotRecords(
    initialMap,
    [
      { ...base, bloodGroup: 'A+', availableUnits: 12 },
      { ...base, bloodGroup: 'B+', availableUnits: 8 },
      { ...base, bloodGroup: 'O+', availableUnits: 15 },
    ],
    120,
    t1,
  );
  assert.equal(r1.updatedCount, 3);
  assert.equal(r1.unchangedCount, 0);

  // Build existing DB map from r1
  for (const rec of r1.recordsToUpsert) {
    initialMap.set(
      `${rec.sourceName}:${rec.externalBankId}:${rec.bloodGroup}:${rec.componentType}`,
      { rawHash: rec.rawHash, availableUnits: rec.availableUnits, sourceName: rec.sourceName, bankName: rec.bankName },
    );
  }

  // Step 2: Identical re-sync skips all 3 records
  const rUnchanged = reconcileSnapshotRecords(
    initialMap,
    [
      { ...base, bloodGroup: 'A+', availableUnits: 12 },
      { ...base, bloodGroup: 'B+', availableUnits: 8 },
      { ...base, bloodGroup: 'O+', availableUnits: 15 },
    ],
    120,
    t2,
  );
  assert.equal(rUnchanged.updatedCount, 0);
  assert.equal(rUnchanged.unchangedCount, 3);

  // Step 3: Official bank updates (A+ 9, B+ 11, O+ 6) -> MUST replace, never add!
  const r2 = reconcileSnapshotRecords(
    initialMap,
    [
      { ...base, bloodGroup: 'A+', availableUnits: 9, sourceUpdatedAt: t2 },
      { ...base, bloodGroup: 'B+', availableUnits: 11, sourceUpdatedAt: t2 },
      { ...base, bloodGroup: 'O+', availableUnits: 6, sourceUpdatedAt: t2 },
    ],
    120,
    t2,
  );
  assert.equal(r2.updatedCount, 3);
  assert.equal(r2.recordsToUpsert.find((x) => x.bloodGroup === 'A+')?.availableUnits, 9);
  assert.equal(r2.recordsToUpsert.find((x) => x.bloodGroup === 'B+')?.availableUnits, 11);
  assert.equal(r2.recordsToUpsert.find((x) => x.bloodGroup === 'O+')?.availableUnits, 6);

  // Step 4: Multi-source conflict (state_portal reports 4 for A+ vs eraktkosh 12) -> flags conflict
  const rConflict = reconcileSnapshotRecords(
    initialMap,
    [{ ...base, sourceName: 'state_portal', externalBankId: 'sp-1', bloodGroup: 'A+', availableUnits: 4, sourceUpdatedAt: t2 }],
    120,
    t2,
  );
  assert.equal(rConflict.conflictCount, 1);
  assert.equal(rConflict.recordsToUpsert[0].conflictFlag, true);

  // Step 5: Availability safety labels never show green Available for stale or unverified
  const nowMs = Date.parse(t2);
  assert.equal(classifySyncedAvailability(9, 'Verified', t2, 120, nowMs), 'Available');
  assert.equal(classifySyncedAvailability(3, 'Verified', t2, 120, nowMs), 'Limited Stock');
  assert.equal(classifySyncedAvailability(0, 'Verified', t2, 120, nowMs), 'Out of Stock');
  assert.equal(classifySyncedAvailability(10, 'Stale', '2026-12-23T01:00:00Z', 120, nowMs), 'Availability Unverified');
  assert.equal(classifySyncedAvailability(null, 'Unavailable', null, 120, nowMs), 'Data Temporarily Unavailable');
});

test('Global blood facility verification excludes dental/eye/vet/general hospitals and separates facility vs inventory status', () => {
  // Excluded non-blood facilities (even if nearby in Guntur, London, or a small village)
  assert.equal(isExcludedNonBloodFacility('Sri Sai Dental Hospital', false), true);
  assert.equal(isExcludedNonBloodFacility('City Eye Hospital & Laser Centre', false), true);
  assert.equal(isExcludedNonBloodFacility('Metro Veterinary Clinic', false), true);
  assert.equal(isExcludedNonBloodFacility('Apex Diagnostic Lab & Pharmacy', false), true);

  // Unverified general hospital or OSM-only name alone MUST NOT pass
  const unverifiedGeneral = classifyGlobalFacility({
    facilityName: 'General City Hospital',
    hasOfficialRegistryId: false,
    hasLicenseNumber: false,
    hasAdminVerification: false,
    isHospitalBloodBankConfirmed: false,
    isStorageCentreConfirmed: false,
    verificationStatus: 'unverified',
  });
  assert.equal(unverifiedGeneral.eligibleForPatientSearch, false);
  assert.equal(unverifiedGeneral.verificationLevel, 'UNVERIFIED');

  // Level 1: Verified Blood Bank
  const level1 = classifyGlobalFacility({
    facilityName: 'Red Cross Blood Bank, Guntur',
    hasOfficialRegistryId: true,
    hasLicenseNumber: true,
    hasAdminVerification: true,
    isHospitalBloodBankConfirmed: false,
    isStorageCentreConfirmed: false,
    verificationStatus: 'verified',
  });
  assert.equal(level1.eligibleForPatientSearch, true);
  assert.equal(level1.verificationLevel, 'LEVEL_1_BLOOD_BANK');

  // Level 2: Verified Hospital Blood Bank
  const level2 = classifyGlobalFacility({
    facilityName: 'St. Thomas Hospital Blood Bank, London',
    hasOfficialRegistryId: false,
    hasLicenseNumber: true,
    hasAdminVerification: true,
    isHospitalBloodBankConfirmed: true,
    isStorageCentreConfirmed: false,
    verificationStatus: 'verified',
  });
  assert.equal(level2.eligibleForPatientSearch, true);
  assert.equal(level2.verificationLevel, 'LEVEL_2_HOSPITAL_BLOOD_BANK');

  // Level 3: Verified Blood Storage Centre (including small towns / villages)
  const level3 = classifyGlobalFacility({
    facilityName: 'Rural Community Blood Storage Centre',
    hasOfficialRegistryId: true,
    hasLicenseNumber: false,
    hasAdminVerification: true,
    isHospitalBloodBankConfirmed: false,
    isStorageCentreConfirmed: true,
    verificationStatus: 'verified',
  });
  assert.equal(level3.eligibleForPatientSearch, true);
  assert.equal(level3.verificationLevel, 'LEVEL_3_BLOOD_STORAGE_CENTRE');

  // Separate inventory status
  assert.equal(classifyGlobalInventoryStatus({ connected: false, availableUnits: null, isFresh: false }), 'Inventory Not Connected');
  assert.equal(classifyGlobalInventoryStatus({ connected: true, availableUnits: 10, isFresh: false }), 'Inventory Data Stale');
  assert.equal(classifyGlobalInventoryStatus({ connected: true, availableUnits: 0, isFresh: true }), 'Verified Out of Stock');
  assert.equal(classifyGlobalInventoryStatus({ connected: true, availableUnits: 3, isFresh: true }), 'Verified Limited Stock');
  assert.equal(classifyGlobalInventoryStatus({ connected: true, availableUnits: 14, isFresh: true }), 'Verified Inventory Available');

  // Country-aware registry coverage metadata
  assert.equal(getCountryRegistryMetadata('IN').authority.includes('e-RaktKosh'), true);
  assert.equal(getCountryRegistryMetadata('GB').authority.includes('NHS'), true);
  assert.equal(getCountryRegistryMetadata('SG').authority.includes('HSA'), true);
  assert.equal(getCountryRegistryMetadata('ZZ').countryCode, 'ZZ');
});
