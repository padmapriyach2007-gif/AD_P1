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

export type NavTab = 'home' | 'blood_banks' | 'donor' | 'emergency' | 'profile';

export type MapFilterCategory = 'all_blood_banks' | 'nearby' | 'hospitals' | 'all_facilities';

export interface Coordinates {
  lat: number;
  lng: number;
}

export type InventoryStatus = 'unverified' | 'verified';

export interface BloodFacility {
  id: string;
  osmType: 'node' | 'way' | 'relation';
  osmId: number;
  name: string;
  kind: FacilityKind;
  coords: Coordinates;
  distanceKm: number;
  address: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
  phone: string | null;
  website: string | null;
  email: string | null;
  openingHours: string | null;
  operator: string | null;
  isEmergency: boolean;
  wheelchair: string | null;
  inventoryStatus: InventoryStatus;
  /** Only populated when verified real inventory exists; never fabricated. */
  verifiedInventory: Partial<Record<BloodGroup, number>> | null;
  rawTags: Record<string, string>;
}

export interface PlaceSuggestion {
  id: string;
  displayName: string;
  shortTitle: string;
  subtitle: string;
  coords: Coordinates;
  type: string;
}

export type UrgencyLevel = 'Critical' | 'Urgent' | 'Scheduled';

export type RequestStatus = 'Active' | 'Fulfilled' | 'Cancelled';

export interface EmergencyRequest {
  id: string;
  patientName: string;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  urgency: UrgencyLevel;
  hospitalName: string;
  locationText: string;
  coords?: Coordinates;
  facilityId?: string;
  contactPhone: string;
  notes: string;
  status: RequestStatus;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  kind: 'emergency' | 'location' | 'donor' | 'info';
  targetTab?: NavTab;
}

export interface DonationRecord {
  id: string;
  date: string;
  locationName: string;
  notes: string;
}

export interface DonorProfile {
  isRegistered: boolean;
  fullName: string;
  bloodGroup: BloodGroup;
  phone: string;
  city: string;
  age: number | '';
  weightKg: number | '';
  availableForEmergency: boolean;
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
