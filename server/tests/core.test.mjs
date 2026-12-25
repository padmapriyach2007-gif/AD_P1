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
import { extractBloodQueryEntities } from '../dist/services/nlBloodSearch.js';
import {
  ALL_INDIA_STATES_UTS,
  INDIA_STATE_DISTRICTS,
  buildBloodGroupBreakdown,
  classifyAvailabilityIndicator,
  classifyFacilityVerificationStatus,
  classifyStockAvailabilityStatus,
  deduplicateStockCentres,
  emptyMatrixRow,
  filterAndSortStockCentres,
  isEligibleVerifiedBloodFacility,
  mapFacilityCategoryBucket,
  partitionAndRankStockCentres,
} from '../dist/services/bloodStockSearch.js';
import {
  applyDonationOutcome,
  computeAdminDashboardSummary,
  detectProfileChangedFields,
  generateUniqueDonorCode,
  maskDonorPhoneForPublic,
} from '../dist/services/donorHistory.js';
import {
  assessDonorEligibility,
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

test('Government-style blood stock availability search: states/districts, 6 statuses, 8-group breakdown, category & hospital exclusion', () => {
  // 1. Dynamic state & district dataset
  assert.equal(ALL_INDIA_STATES_UTS.length >= 36, true);
  assert.equal(INDIA_STATE_DISTRICTS['Andhra Pradesh'].includes('Guntur'), true);
  assert.equal(INDIA_STATE_DISTRICTS['Telangana'].includes('Hyderabad'), true);

  // 2. All 6 inventory statuses — missing stock (null) is NEVER Out of Stock (0), stale is NEVER live
  const nowMs = Date.parse('2026-12-23T12:00:00Z');
  const freshTs = '2026-12-23T11:30:00Z';
  const staleTs = '2026-12-23T04:00:00Z';

  assert.equal(classifyStockAvailabilityStatus({ verified: true, availableUnits: 12, officialUpdatedAt: freshTs, maxAgeMinutes: 120, nowMs }), 'Available');
  assert.equal(classifyStockAvailabilityStatus({ verified: true, availableUnits: 3, officialUpdatedAt: freshTs, maxAgeMinutes: 120, nowMs }), 'Limited Stock');
  assert.equal(classifyStockAvailabilityStatus({ verified: true, availableUnits: 0, officialUpdatedAt: freshTs, maxAgeMinutes: 120, nowMs }), 'Out of Stock');
  assert.equal(classifyStockAvailabilityStatus({ verified: false, availableUnits: null, officialUpdatedAt: null, maxAgeMinutes: 120, nowMs }), 'Inventory Not Verified');
  assert.equal(classifyStockAvailabilityStatus({ verified: true, availableUnits: null, officialUpdatedAt: freshTs, maxAgeMinutes: 120, nowMs }), 'Inventory Not Verified');
  assert.equal(classifyStockAvailabilityStatus({ verified: true, availableUnits: 15, officialUpdatedAt: staleTs, maxAgeMinutes: 120, nowMs }), 'Inventory Data Stale');
  assert.equal(classifyStockAvailabilityStatus({ verified: true, availableUnits: 10, officialUpdatedAt: freshTs, maxAgeMinutes: 120, nowMs, sourceTemporarilyUnavailable: true }), 'Source Temporarily Unavailable');

  // 3. Ordinary hospitals are excluded; Government, Other Verified, Hospital Blood Bank, Storage Centre are bucketed
  assert.equal(isEligibleVerifiedBloodFacility({
    name: 'City General Hospital',
    hasOfficialRegistryId: false,
    hasLicenseNumber: false,
    hasAdminVerification: false,
    isHospitalBloodBankConfirmed: false,
    isStorageCentreConfirmed: false,
    verificationStatus: 'unverified',
  }), false);

  assert.equal(mapFacilityCategoryBucket({ category: 'Government', centreType: 'Blood Bank', name: 'GGH Guntur Blood Bank' }), 'Government Blood Banks');
  assert.equal(mapFacilityCategoryBucket({ category: 'Charitable', centreType: 'Blood Bank', name: 'Red Cross Blood Centre' }), 'Other Verified Blood Banks');
  assert.equal(mapFacilityCategoryBucket({ category: 'Private', centreType: 'Hospital Blood Bank', name: 'Apollo Hospital Blood Bank' }), 'Verified Hospital Blood Banks');
  assert.equal(mapFacilityCategoryBucket({ category: 'Public', centreType: 'Blood Storage Centre', name: 'Tenali Blood Storage Centre' }), 'Verified Blood Storage Centres');

  // 4. 8-Blood-Group x Component breakdown preserves exact source quantities & keeps null distinct from 0
  const wbRow = emptyMatrixRow('Whole Blood');
  wbRow.units['A+Ve'] = 8;
  wbRow.units['O-Ve'] = 0;
  const prbcRow = emptyMatrixRow('Packed Red Blood Cells (PRBC)');
  prbcRow.units['A+Ve'] = 5;
  const pltRow = emptyMatrixRow('Platelets');
  pltRow.units['B+Ve'] = 2;
  const plsRow = emptyMatrixRow('Plasma');
  plsRow.units['AB+Ve'] = 6;

  const breakdown = buildBloodGroupBreakdown([wbRow, prbcRow, pltRow, plsRow]);
  assert.equal(breakdown.length, 8);
  const aPos = breakdown.find((r) => r.bloodGroup === 'A+');
  const oNeg = breakdown.find((r) => r.bloodGroup === 'O-');
  const bPos = breakdown.find((r) => r.bloodGroup === 'B+');
  const abPos = breakdown.find((r) => r.bloodGroup === 'AB+');
  assert.equal(aPos?.wholeBlood, 8);
  assert.equal(aPos?.prbc, 5);
  assert.equal(aPos?.platelets, null);
  assert.equal(oNeg?.wholeBlood, 0);
  assert.equal(oNeg?.prbc, null);
  assert.equal(bPos?.platelets, 2);
  assert.equal(abPos?.plasma, 6);

  // 5. Filtering by State, District, Category Bucket, Empty Results, Unverified Exclusion, Deduplication & Sorting
  const sample = [
    {
      id: 'test-1', name: 'Govt General Hospital Blood Bank', address: 'Guntur', state: 'Andhra Pradesh', district: 'Guntur', city: 'Guntur',
      category: 'Government', categoryBucket: 'Government Blood Banks', centreType: 'Blood Bank', phone: '104', email: null,
      lat: 16.3, lng: 80.4, distanceKm: 4.2, bloodGroup: 'O+', component: 'Whole Blood', availableUnits: 12,
      availabilityStatus: 'Available', availabilitySummary: 'O+: 12', totalMatchingUnits: 12,
      officialUpdatedAt: freshTs, lastUpdatedAt: freshTs, lastSyncedAt: freshTs, dataSource: 'eraktkosh',
      facilityVerificationStatus: 'Verified', verificationStatus: 'Verified Live', stockMatrix: [wbRow], bloodGroupBreakdown: breakdown,
    },
    {
      // Duplicate of test-1 from directory with lower priority -> must be deduplicated
      id: 'test-1-dup', name: 'Govt General Hospital Blood Bank', address: 'Guntur', state: 'Andhra Pradesh', district: 'Guntur', city: 'Guntur',
      category: 'Directory', categoryBucket: 'Government Blood Banks', centreType: 'Blood Bank', phone: null, email: null,
      lat: 16.3, lng: 80.4, distanceKm: 4.2, bloodGroup: 'O+', component: 'Whole Blood', availableUnits: null,
      availabilityStatus: 'Inventory Not Verified', availabilitySummary: 'Inventory Not Verified', totalMatchingUnits: null,
      officialUpdatedAt: null, lastUpdatedAt: null, lastSyncedAt: freshTs, dataSource: 'google_places',
      facilityVerificationStatus: 'Pending Verification', verificationStatus: 'Unverified Directory', stockMatrix: [wbRow], bloodGroupBreakdown: breakdown,
    },
    {
      id: 'test-2', name: 'Red Cross Blood Centre', address: 'Vijayawada', state: 'Andhra Pradesh', district: 'Krishna', city: 'Vijayawada',
      category: 'Charitable', categoryBucket: 'Other Verified Blood Banks', centreType: 'Blood Bank', phone: null, email: null,
      lat: 16.5, lng: 80.6, distanceKm: 1.5, bloodGroup: 'O+', component: 'Whole Blood', availableUnits: 3,
      availabilityStatus: 'Limited Stock', availabilitySummary: 'O+: 3', totalMatchingUnits: 3,
      officialUpdatedAt: staleTs, lastUpdatedAt: staleTs, lastSyncedAt: freshTs, dataSource: 'lifelink_db',
      facilityVerificationStatus: 'Verified', verificationStatus: 'Registered / Manual', stockMatrix: [wbRow], bloodGroupBreakdown: breakdown,
    },
    {
      id: 'test-3-unver', name: 'Unverified Directory Blood Centre', address: 'Guntur', state: 'Andhra Pradesh', district: 'Guntur', city: 'Guntur',
      category: 'Directory', categoryBucket: 'Other Verified Blood Banks', centreType: 'Blood Bank', phone: null, email: null,
      lat: 16.35, lng: 80.45, distanceKm: 2.1, bloodGroup: 'O+', component: 'Whole Blood', availableUnits: null,
      availabilityStatus: 'Inventory Not Verified', availabilitySummary: 'Inventory Not Verified', totalMatchingUnits: null,
      officialUpdatedAt: null, lastUpdatedAt: null, lastSyncedAt: freshTs, dataSource: 'google_places',
      facilityVerificationStatus: 'Pending Verification', verificationStatus: 'Unverified Directory', stockMatrix: [wbRow], bloodGroupBreakdown: breakdown,
    },
  ];

  // Independent facility verification statuses
  assert.equal(classifyFacilityVerificationStatus({ verified: true }), 'Verified');
  assert.equal(classifyFacilityVerificationStatus({ verified: false }), 'Pending Verification');
  assert.equal(classifyFacilityVerificationStatus({ verificationStatus: 'Rejected' }), 'Rejected');
  assert.equal(classifyFacilityVerificationStatus({ verificationStatus: 'Suspended' }), 'Suspended');

  // Deduplication keeps live verified record over directory duplicate
  const deduped = deduplicateStockCentres(sample);
  assert.equal(deduped.length, 3);
  assert.equal(deduped.find((d) => d.name.includes('Govt General'))?.id, 'test-1');

  // Default verified-only filtering excludes unverified facilities
  assert.equal(filterAndSortStockCentres(sample, { state: 'Andhra Pradesh', district: 'Guntur' }).length, 1);
  assert.equal(filterAndSortStockCentres(sample, { state: 'Andhra Pradesh', district: 'Guntur', includeUnverified: true }).length, 2);
  assert.equal(filterAndSortStockCentres(sample, { categoryBucket: 'Government Blood Banks' }).length, 1);
  assert.equal(filterAndSortStockCentres(sample, { state: 'Kerala' }).length, 0);
  assert.equal(filterAndSortStockCentres(sample, { sortBy: 'availability' })[0].id, 'test-1');
  assert.equal(filterAndSortStockCentres(sample, { sortBy: 'nearest' })[0].id, 'test-2');
  assert.equal(filterAndSortStockCentres(sample, { sortBy: 'latest' })[0].id, 'test-1');

  // 6. High-availability ranking (20 -> 8 -> 2), 3 tabs (ALL / HOSPITALS / BLOOD BANKS), & separate unverified section
  const rankedInput = [
    { ...sample[0], id: 'r-2', name: 'Low Stock Hospital Blood Bank', categoryBucket: 'Verified Hospital Blood Banks', centreType: 'Hospital Blood Bank', district: 'Guntur', availableUnits: 2, availabilityStatus: 'Limited Stock', facilityVerificationStatus: 'Verified' },
    { ...sample[0], id: 'r-20', name: 'High Stock Blood Bank', categoryBucket: 'Government Blood Banks', centreType: 'Blood Bank', district: 'Guntur', availableUnits: 20, availabilityStatus: 'Available', facilityVerificationStatus: 'Verified' },
    { ...sample[0], id: 'r-8', name: 'Mid Stock Hospital Blood Bank', categoryBucket: 'Verified Hospital Blood Banks', centreType: 'Hospital Blood Bank', district: 'Guntur', availableUnits: 8, availabilityStatus: 'Available', facilityVerificationStatus: 'Verified' },
    { ...sample[0], id: 'r-unv', name: 'No Feed Blood Bank', categoryBucket: 'Other Verified Blood Banks', centreType: 'Blood Bank', district: 'Guntur', availableUnits: null, availabilityStatus: 'Inventory Not Verified', facilityVerificationStatus: 'Verified' },
  ];
  const partAll = partitionAndRankStockCentres(rankedInput, { state: 'Andhra Pradesh', district: 'Guntur', facilityTab: 'all' });
  assert.deepEqual(partAll.counts, { all: 4, hospitals: 2, bloodBanks: 2 });
  assert.deepEqual(partAll.rankedVerifiedCentres.map((x) => x.id), ['r-20', 'r-8', 'r-2']);
  assert.deepEqual(partAll.unverifiedStockCentres.map((x) => x.id), ['r-unv']);
  assert.equal(classifyAvailabilityIndicator('Available', 20), 'High Availability');
  assert.equal(classifyAvailabilityIndicator('Limited Stock', 2), 'Limited Availability');

  const partHosp = partitionAndRankStockCentres(rankedInput, { state: 'Andhra Pradesh', district: 'Guntur', facilityTab: 'hospital' });
  assert.deepEqual(partHosp.rankedVerifiedCentres.map((x) => x.id), ['r-8', 'r-2']);

  const partBb = partitionAndRankStockCentres(rankedInput, { state: 'Andhra Pradesh', district: 'Guntur', facilityTab: 'blood_bank' });
  assert.deepEqual(partBb.rankedVerifiedCentres.map((x) => x.id), ['r-20']);
  assert.deepEqual(partBb.unverifiedStockCentres.map((x) => x.id), ['r-unv']);
});

test('90-day blood donation eligibility validation: 30-day O+ donor, 10/30/60/89 blocked vs 90/100/120 allowed, never donated & invalid date', () => {
  const now = new Date('2026-12-24T18:30:00Z');
  const daysAgoIso = (days) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - days * 86400000);
    return d.toISOString().slice(0, 10);
  };

  // 1. Exact 30-day O+ donor scenario
  const thirty = assessDonorEligibility({
    age: 25,
    weightKg: 65,
    neverDonated: false,
    lastDonationDate: daysAgoIso(30),
    intervalDays: 90,
    nowDate: now,
  });
  assert.equal(thirty.status, 'Temporarily Not Eligible');
  assert.equal(thirty.daysSinceLastDonation, 30);
  assert.equal(thirty.intervalDays, 90);
  assert.equal(thirty.daysRemaining, 60);

  // 2. Multiple intervals: 10, 30, 60, 89 -> Not Eligible; 90, 100, 120 -> Preliminary Eligible
  for (const d of [10, 30, 60, 89]) {
    const res = assessDonorEligibility({
      age: 28,
      weightKg: 68,
      neverDonated: false,
      lastDonationDate: daysAgoIso(d),
      intervalDays: 90,
      nowDate: now,
    });
    assert.equal(res.status, 'Temporarily Not Eligible', `Expected ${d} days to be blocked`);
    assert.equal(res.daysSinceLastDonation, d);
    assert.equal(res.daysRemaining, 90 - d);
  }
  for (const d of [90, 100, 120]) {
    const res = assessDonorEligibility({
      age: 28,
      weightKg: 68,
      neverDonated: false,
      lastDonationDate: daysAgoIso(d),
      intervalDays: 90,
      nowDate: now,
    });
    assert.equal(res.status, 'Preliminary Eligible', `Expected ${d} days to be Preliminary Eligible`);
    assert.equal(res.daysSinceLastDonation, d);
    assert.equal(res.daysRemaining, 0);
  }

  // 3. Never Donated -> Preliminary Eligible
  const never = assessDonorEligibility({ age: 24, weightKg: 60, neverDonated: true, lastDonationDate: null, nowDate: now });
  assert.equal(never.status, 'Preliminary Eligible');
  assert.equal(never.daysRemaining, 0);

  // 4. Invalid donation date -> Medical Screening Required (never assumed eligible)
  const invalid = assessDonorEligibility({ age: 24, weightKg: 60, neverDonated: false, lastDonationDate: 'not-a-date', nowDate: now });
  assert.equal(invalid.status, 'Medical Screening Required');
});

test('Donor database & historical records: unique codes, profile diffs, Completed-only donation stats, privacy masking & admin KPIs', () => {
  const code1 = generateUniqueDonorCode('abc123');
  const code2 = generateUniqueDonorCode('xyz789');
  assert.equal(code1.startsWith('BB-DNR-'), true);
  assert.notEqual(code1, code2);

  const regDiff = detectProfileChangedFields(null, { fullName: 'A', bloodGroup: 'O+' });
  assert.equal(regDiff.eventType, 'registration');
  const bgDiff = detectProfileChangedFields({ fullName: 'A', bloodGroup: 'O+' }, { fullName: 'A', bloodGroup: 'A+' });
  assert.equal(bgDiff.eventType, 'blood_group_change');

  const now = new Date('2026-12-24T12:00:00Z');
  // Cancelled donation MUST NOT update lastDonationDate or totalSuccessfulDonations
  const cancelled = applyDonationOutcome({
    currentLastDonationDate: '2026-08-01',
    currentSuccessfulCount: 2,
    currentEligibilityStatus: 'Preliminary Eligible',
    age: 26,
    weightKg: 64,
    donation: { donorId: 'd1', bloodGroup: 'O+', facilityName: 'GGH', donationDate: '2026-12-20', status: 'Cancelled' },
    nowDate: now,
  });
  assert.equal(cancelled.shouldUpdateDonorStats, false);
  assert.equal(cancelled.nextSuccessfulCount, 2);
  assert.equal(cancelled.nextLastDonationDate, '2026-08-01');

  // Completed donation 10 days ago MUST update stats and trigger 90-day lock (80 days remaining)
  const completed = applyDonationOutcome({
    currentLastDonationDate: '2026-08-01',
    currentSuccessfulCount: 2,
    currentEligibilityStatus: 'Preliminary Eligible',
    age: 26,
    weightKg: 64,
    donation: { donorId: 'd1', bloodGroup: 'O+', facilityName: 'GGH', donationDate: '2026-12-14', status: 'Completed' },
    nowDate: now,
  });
  assert.equal(completed.shouldUpdateDonorStats, true);
  assert.equal(completed.nextSuccessfulCount, 3);
  assert.equal(completed.nextLastDonationDate, '2026-12-14');
  assert.equal(completed.newEligibility.status, 'Temporarily Not Eligible');
  assert.equal(completed.newEligibility.daysRemaining, 80);

  assert.equal(maskDonorPhoneForPublic('+91 98765 43210'), '••••••3210');

  const kpis = computeAdminDashboardSummary(
    [
      { eligibilityStatus: 'Preliminary Eligible', totalSuccessfulDonations: 3 },
      { eligibilityStatus: 'Temporarily Not Eligible', totalSuccessfulDonations: 1 },
    ],
    [
      { donorResponse: 'Accepted', fulfilmentStatus: 'Pending' },
      { donorResponse: 'Declined', fulfilmentStatus: 'Pending' },
    ],
  );
  assert.deepEqual(kpis, {
    totalRegisteredDonors: 2,
    totalSuccessfulDonations: 4,
    currentlyEligibleDonors: 1,
    temporarilyIneligibleDonors: 1,
    activeEmergencyResponses: 1,
  });
});

test('Natural language blood & plasma search extracts blood group, component, units, radius, and hospital/location', () => {
  const q1 = extractBloodQueryEntities('Find O negative blood near Apollo Hospital Hyderabad.');
  assert.equal(q1.bloodGroup, 'O-');
  assert.equal(q1.hospitalOrLocation, 'Apollo Hospital Hyderabad');
  assert.equal(q1.useCurrentLocation, false);

  const q2 = extractBloodQueryEntities('Where can I get AB positive plasma near me?');
  assert.equal(q2.bloodGroup, 'AB+');
  assert.equal(q2.component, 'FFP');
  assert.equal(q2.useCurrentLocation, true);

  const q3 = extractBloodQueryEntities('Show hospitals with available platelets within 10 km.');
  assert.equal(q3.component, 'Platelets');
  assert.equal(q3.radiusKm, 10);

  const q4 = extractBloodQueryEntities('Find blood banks near Gandhi Hospital.');
  assert.equal(q4.hospitalOrLocation, 'Gandhi Hospital');

  const q5 = extractBloodQueryEntities('Which nearby facility has 5 units of B positive blood?');
  assert.equal(q5.bloodGroup, 'B+');
  assert.equal(q5.unitsNeeded, 5);
  assert.equal(q5.useCurrentLocation, true);
});
