export type BloodGroup = 'O+' | 'O-' | 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-';

export const BLOOD_GROUPS: BloodGroup[] = [
  'O+',
  'O-',
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
];

export type FacilityKind = 'blood_bank' | 'donation_center' | 'hospital';

export type InventoryState = 'verified' | 'unavailable' | 'not_registered';

export type NavTab = 'home' | 'blood_banks' | 'donor' | 'emergency' | 'profile';

export type MapFilterCategory = 'all_facilities' | 'all_blood_banks' | 'nearby' | 'hospitals' | 'verified_only';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface InventoryRecord {
  bloodGroup: BloodGroup;
  unitsAvailable: number;
  status: 'verified' | 'unavailable';
  verifiedAt: string;
  updatedBy: string | null;
}

export interface BloodFacility {
  id: string;
  placeId: string;
  name: string;
  kind: FacilityKind;
  coords: Coordinates;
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
  isRegistered: boolean;
  registeredBankId: string | null;
  inventoryState: InventoryState;
  inventory: InventoryRecord[];
  lastInventoryUpdatedAt: string | null;
  hasCompatibleVerifiedStock: boolean;
  compatibleUnitsAvailable: number;
}

export interface PlaceSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  types: string[];
}

export interface ReverseGeocodeInfo {
  formattedAddress: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
}

export type UrgencyLevel = 'Critical' | 'Urgent' | 'Scheduled';
export type RequestStatus = 'Active' | 'Fulfilled' | 'Cancelled';

export interface RequestResponseItem {
  id: string;
  requestId: string;
  responderType: 'blood_bank' | 'donor';
  bloodBankId?: string | null;
  responderName: string;
  status: 'offered' | 'accepted' | 'declined';
  unitsOffered?: number | null;
  contactPhone?: string | null;
  message: string;
  createdAt: string;
}

export interface EmergencyRequest {
  id: string;
  patientName: string;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  urgency: UrgencyLevel;
  hospitalName: string;
  hospitalPlaceId?: string | null;
  locationText: string;
  city?: string | null;
  country?: string | null;
  coords?: Coordinates;
  contactPhone: string;
  notes: string;
  status: RequestStatus;
  createdAt: string;
  responses?: RequestResponseItem[];
  source?: 'server' | 'local';
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  kind: 'emergency' | 'location' | 'donor' | 'info' | 'inventory';
  targetTab?: NavTab;
}

export interface DonationRecord {
  id: string;
  date: string;
  locationName: string;
  notes: string;
}

export interface DonorProfile {
  donorId?: string | null;
  isRegistered: boolean;
  fullName: string;
  bloodGroup: BloodGroup;
  phone: string;
  email: string;
  city: string;
  country: string;
  age: number | '';
  weightKg: number | '';
  availableForEmergency: boolean;
  consentNotifications: boolean;
  lastDonationDate: string;
  registeredAt: string | null;
}

export interface UserProfile {
  fullName: string;
  email: string;
  phone: string;
  bloodGroup: BloodGroup;
  defaultRadiusKm: number;
  emergencyAlerts: boolean;
  donationReminders: boolean;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'info' | 'warning';
}

export type GeolocationStatus =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'error';

export interface BackendHealth {
  ok: boolean;
  googleMapsServerKeyConfigured: boolean;
  database: {
    configured: boolean;
    connected: boolean;
    error?: string;
  };
  socketIo: boolean;
  timestamp: string;
}

export interface RegisteredBloodBank {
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

export type TrafficCondition = 'NORMAL' | 'MODERATE' | 'HEAVY' | 'UNKNOWN';

export interface RouteOption {
  index: number;
  label: string;
  distanceKm: number;
  durationSeconds: number;
  durationText: string;
  staticDurationSeconds: number | null;
  trafficCondition: TrafficCondition;
  encodedPolyline: string;
  coordinates: Coordinates[];
  steps: string[];
}

export interface ActiveRouteBundle {
  originLabel: string;
  destinationLabel: string;
  origin: Coordinates;
  destination: Coordinates;
  routes: RouteOption[];
  fastestIndex: number;
  shortestIndex: number;
  selectedIndex: number;
}

export interface PublicDonorMarker {
  id: string;
  bloodGroup: BloodGroup;
  approximateCoords: Coordinates;
  approxRadiusMeters: number;
  distanceKm: number;
  eligibleNow: boolean;
}

export type DeliveryStatus = 'Accepted' | 'Picked Up' | 'In Transit' | 'Arrived';

export interface LiveDeliveryItem {
  id: string;
  requestId: string;
  courierName: string;
  status: DeliveryStatus;
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  currentLat: number | null;
  currentLng: number | null;
  remainingDistanceKm: number | null;
  etaSeconds: number | null;
  updatedAt: string;
}
