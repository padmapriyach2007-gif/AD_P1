import type { BloodGroup } from './bloodlink';

export type UserRole = 'donor' | 'patient' | 'blood_bank' | 'admin';
export type SupportedLanguage = 'en' | 'te' | 'hi';
export type BloodComponentType = 'Whole Blood' | 'PRBC' | 'Platelets' | 'Plasma';
export type DonorResponseChoice = 'coming' | 'contact_me' | 'not_available' | 'maybe_later';
export type PriorityLevel = 'Critical' | 'High' | 'Medium' | 'Normal';
export type StockLevel = 'sufficient' | 'low' | 'critical' | 'unavailable';

export const COMPONENT_TYPES: BloodComponentType[] = [
  'Whole Blood',
  'PRBC',
  'Platelets',
  'Plasma',
];

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  role: UserRole;
  preferredLanguage: SupportedLanguage;
  token?: string;
  isDemo?: boolean;
}

export interface InventoryBatch {
  id: string;
  batchCode: string;
  bloodBankId: string;
  bloodBankName: string;
  city: string;
  bloodGroup: BloodGroup;
  componentType: BloodComponentType;
  unitsAvailable: number;
  collectionDate: string;
  expiryDate: string;
  status: 'available' | 'reserved' | 'expired' | 'transferred' | 'depleted';
  lastUpdated: string;
  isDemo?: boolean;
}

export interface StockTransfer {
  id: string;
  fromBankId: string;
  fromBankName: string;
  toBankId: string;
  toBankName: string;
  bloodGroup: BloodGroup;
  componentType: BloodComponentType;
  units: number;
  status: 'requested' | 'approved' | 'in_transit' | 'completed' | 'rejected';
  notes: string;
  createdAt: string;
}

export interface LiveDonorRecord {
  id: string;
  fullName: string;
  bloodGroup: BloodGroup;
  rarePhenotype?: string;
  city: string;
  distanceKm: number;
  approxLat: number;
  approxLng: number;
  lastDonationDate: string | null;
  available: boolean;
  verified: boolean;
  donationsCompleted: number;
  responsesAccepted: number;
  totalInvitations: number;
  age: number;
  phoneMasked: string;
  isDemo?: boolean;
}

export interface LiveDonorResponse {
  id: string;
  requestId: string;
  donorId: string;
  donorName: string;
  bloodGroup: BloodGroup;
  responseType: DonorResponseChoice;
  distanceKm: number;
  estimatedArrivalMinutes: number | null;
  arrivalStatus: 'pending' | 'en_route' | 'arrived' | 'cancelled';
  donationConfirmationStatus: 'pending' | 'screened' | 'completed' | 'deferred';
  message: string;
  respondedAt: string;
}

export interface RequestTimelineEvent {
  id: string;
  requestId: string;
  title: string;
  description: string;
  actorRole: string;
  timestamp: string;
}

export interface PlatformEmergencyRequest {
  id: string;
  patientLabel: string;
  bloodGroup: BloodGroup;
  componentType: BloodComponentType;
  unitsRequired: number;
  unitsFulfilled: number;
  hospitalName: string;
  city: string;
  locationText: string;
  reportedUrgency: 'Critical' | 'Urgent' | 'Scheduled';
  priorityLevel: PriorityLevel;
  priorityScore: number;
  hospitalVerified: boolean;
  contactMasked: string;
  status: 'Active' | 'Matched' | 'Confirmed' | 'Fulfilled' | 'Cancelled';
  searchRadiusKm: number;
  notificationsSent: number;
  createdAt: string;
  timeline: RequestTimelineEvent[];
  isDemo?: boolean;
}

export interface CampaignItem {
  id: string;
  title: string;
  description: string;
  bloodGroup: BloodGroup;
  componentType: BloodComponentType;
  requiredUnits: number;
  fulfilledUnits: number;
  hospitalName: string;
  locationText: string;
  city: string;
  urgency: PriorityLevel;
  startDate: string;
  endDate: string;
  status: 'active' | 'fulfilled' | 'closed';
  responseCount: number;
  isDemo?: boolean;
}

export interface HospitalRecord {
  id: string;
  name: string;
  city: string;
  address: string;
  verified: boolean;
  activeRequests: number;
  phone: string;
}

export interface BankDirectoryRecord {
  id: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  verified: boolean;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: UserRole | 'system';
  action: string;
  entityType: string;
  entityId: string;
  timestamp: string;
  details: string;
}

export type PlatformView =
  | 'blood_request'
  | 'eraktkosh_portal'
  | 'bloodbee_hub'
  | 'availability_dashboard'
  | 'donor_availability'
  | 'compat_guide'
  | 'home'
  | 'inventory'
  | 'radar'
  | 'campaigns'
  | 'rare_blood'
  | 'role_dashboard'
  | 'blood_banks'
  | 'donor'
  | 'emergency'
  | 'profile';

export interface SavedBloodRequestDraft {
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  urgency: 'Critical' | 'Urgent' | 'Normal';
  hospitalChoice: string;
  hospitalName: string;
  contactPhone: string;
  locationLabel: string;
  submitted: boolean;
  status: 'Pending' | 'Matched' | 'Confirmed' | 'Fulfilled';
  updatedAt: string;
}
