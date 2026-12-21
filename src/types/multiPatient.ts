import type { BloodGroup } from './bloodlink';

export type PatientEmergencyLevel = 'Critical' | 'High' | 'Moderate' | 'Normal';

export interface PatientMatchBankItem {
  id: string;
  name: string;
  distanceKm: number;
  phone: string | null;
  verifiedStockUnits: number;
  inventoryState: 'verified' | 'unavailable' | 'not_registered';
}

export interface PatientMatchResult {
  evaluatedAt: string;
  bloodGroup: BloodGroup;
  compatibleGroups: BloodGroup[];
  unitsRequested: number;
  compatibleDonorsFound: number;
  assignedDonorIds: string[];
  donorConflictAvoided: number;
  nearbyBanks: PatientMatchBankItem[];
  nearestDistanceKm: number | null;
  status: 'Complete' | 'Partial' | 'Insufficient' | 'Pending';
  note: string;
}

export interface PatientRequestRecord {
  id: string;
  label: string;
  patientName: string;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  emergencyLevel: PatientEmergencyLevel;
  hospitalChoice: string;
  hospitalName: string;
  hospitalLocation: string;
  countryCode: string;
  contactPhone: string;
  alternatePhone: string;
  notes: string;
  saved: boolean;
  updatedAt: string;
  matchResult: PatientMatchResult | null;
}

export const EMERGENCY_LEVEL_META: Record<
  PatientEmergencyLevel,
  { rank: number; badge: string; desc: string; color: string }
> = {
  Critical: {
    rank: 1,
    badge: 'Critical',
    desc: 'Immediate life-threatening need (trauma, ICU, active bleeding).',
    color: '#c62828',
  },
  High: {
    rank: 2,
    badge: 'High',
    desc: 'Urgent surgery or severe anemia requiring blood within hours.',
    color: '#ea580c',
  },
  Moderate: {
    rank: 3,
    badge: 'Moderate',
    desc: 'Needed today for ongoing ward care or planned transfusion.',
    color: '#d97706',
  },
  Normal: {
    rank: 4,
    badge: 'Normal',
    desc: 'Scheduled procedure or routine replenishment with flexible timing.',
    color: '#059669',
  },
};

export const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+49', label: 'Germany (+49)' },
];

export function createPatientRecord(index: number, seed?: Partial<PatientRequestRecord>): PatientRequestRecord {
  const uid = `PT-${Date.now().toString(36).slice(-4).toUpperCase()}-${index}`;
  return {
    id: seed?.id || uid,
    label: seed?.label || `Patient ${index}`,
    patientName: seed?.patientName ?? '',
    bloodGroup: seed?.bloodGroup ?? 'O+',
    unitsNeeded: seed?.unitsNeeded ?? 2,
    emergencyLevel: seed?.emergencyLevel ?? 'Critical',
    hospitalChoice: seed?.hospitalChoice ?? '(Enter hospital manually)',
    hospitalName: seed?.hospitalName ?? '',
    hospitalLocation: seed?.hospitalLocation ?? '',
    countryCode: seed?.countryCode ?? '+91',
    contactPhone: seed?.contactPhone ?? '',
    alternatePhone: seed?.alternatePhone ?? '',
    notes: seed?.notes ?? '',
    saved: seed?.saved ?? false,
    updatedAt: seed?.updatedAt ?? new Date().toISOString(),
    matchResult: seed?.matchResult ?? null,
  };
}

export function getPatientMissingFields(p: PatientRequestRecord): string[] {
  const missing: string[] = [];
  if (!p.bloodGroup) missing.push('Blood Group');
  if (!Number.isFinite(p.unitsNeeded) || p.unitsNeeded < 1 || p.unitsNeeded > 50) {
    missing.push('Valid Units (1–50)');
  }
  if (!p.emergencyLevel) missing.push('Emergency Level');
  if (!p.hospitalName.trim()) missing.push('Hospital Name');
  const digits = p.contactPhone.replace(/\D/g, '');
  if (digits.length < 6) missing.push('Valid Contact Number');
  return missing;
}

export function getPatientCompletionPercent(p: PatientRequestRecord): number {
  const checks = [
    Boolean(p.bloodGroup),
    p.unitsNeeded >= 1 && p.unitsNeeded <= 50,
    Boolean(p.emergencyLevel),
    Boolean(p.hospitalName.trim()),
    p.contactPhone.replace(/\D/g, '').length >= 6,
  ];
  const done = checks.filter(Boolean).length;
  return Math.round((done / checks.length) * 100);
}
