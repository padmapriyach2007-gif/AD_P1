import type { BloodGroup } from './services/compatibility.js';

export type FacilityKind = 'blood_bank' | 'donation_center' | 'hospital';
export type InventoryState = 'verified' | 'unavailable' | 'not_registered';

export interface InventoryRecord {
  bloodGroup: BloodGroup;
  unitsAvailable: number;
  status: 'verified' | 'unavailable';
  verifiedAt: string;
  updatedBy: string | null;
}

export interface DiscoveredFacility {
  id: string;
  placeId: string;
  name: string;
  kind: FacilityKind;
  coords: { lat: number; lng: number };
  address: string;
  city: string | null;
  country: string | null;
  phone: string | null;
  website: string | null;
  googleMapsUri: string | null;
  openingHours: string[];
  openNow: boolean | null;
  businessStatus: string | null;
  types: string[];
  distanceKm: number;
  distanceSource: 'routes_api' | 'haversine';
  durationSeconds: number | null;
  durationText: string | null;
  /** Database registration & verified inventory (never fabricated). */
  isRegistered: boolean;
  registeredBankId: string | null;
  inventoryState: InventoryState;
  inventory: InventoryRecord[];
  lastInventoryUpdatedAt: string | null;
  hasCompatibleVerifiedStock: boolean;
  compatibleUnitsAvailable: number;
}
