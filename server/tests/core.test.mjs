import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BLOOD_GROUPS,
  getCompatibleDonorGroups,
  haversineDistanceKm,
  isBloodGroup,
} from '../dist/services/compatibility.js';
import { sortFacilitiesSmart } from '../dist/services/matching.js';
import { generateApiKey, hashApiKey, verifyApiKey } from '../dist/middleware/security.js';
import { coarsenDonorCoords, isValidDeliveryTransition } from '../dist/services/privacy.js';
import { classifyTrafficLevel, decodePolyline } from '../dist/services/googleRoutes.js';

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
