import { haversineDistanceKm, type BloodGroup } from './compatibility.js';

export type BloodComponentType = 'Whole Blood' | 'PRBC' | 'Platelets' | 'Plasma';
export type StockLevel = 'sufficient' | 'low' | 'critical' | 'unavailable';
export type PriorityLevel = 'Critical' | 'High' | 'Medium' | 'Normal';
export type ExpiryStatus = 'expired' | 'expiring_48h' | 'expiring_7d' | 'fresh';

export interface InventoryBatchLike {
  id: string;
  bloodBankId: string;
  bloodBankName?: string;
  bloodGroup: BloodGroup;
  componentType: BloodComponentType;
  unitsAvailable: number;
  collectionDate: string;
  expiryDate: string;
}

export interface EligibilityResult {
  eligible: boolean;
  lastDonationDate: string | null;
  nextEligibleDate: string | null;
  daysRemaining: number;
  intervalDays: number;
  disclaimer: string;
}

function toUtcMidnightMs(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function calculateEligibility(
  lastDonationDate: string | null | undefined,
  intervalDays = 90,
  nowDate: Date = new Date(),
): EligibilityResult {
  const disclaimer =
    'Configurable planning estimate only — final donation eligibility must be confirmed by authorized medical personnel.';
  if (!lastDonationDate) {
    return {
      eligible: true,
      lastDonationDate: null,
      nextEligibleDate: null,
      daysRemaining: 0,
      intervalDays,
      disclaimer,
    };
  }
  const last = new Date(lastDonationDate);
  if (Number.isNaN(last.getTime())) {
    return {
      eligible: false,
      lastDonationDate,
      nextEligibleDate: null,
      daysRemaining: intervalDays,
      intervalDays,
      disclaimer,
    };
  }
  const lastMid = toUtcMidnightMs(last);
  const nowMid = toUtcMidnightMs(nowDate);
  const daysElapsed = Math.max(0, Math.floor((nowMid - lastMid) / 86400000));
  const daysRemaining = Math.max(0, intervalDays - daysElapsed);
  const next = new Date(lastMid + intervalDays * 86400000);
  return {
    eligible: daysRemaining === 0,
    lastDonationDate: new Date(lastMid).toISOString().slice(0, 10),
    nextEligibleDate: next.toISOString().slice(0, 10),
    daysRemaining,
    intervalDays,
    disclaimer,
  };
}

export type DonorEligibilityStatus =
  | 'Preliminary Eligible'
  | 'Temporarily Not Eligible'
  | 'Medical Screening Required';

export interface DonorEligibilityAssessment {
  status: DonorEligibilityStatus;
  daysSinceLastDonation: number | null;
  daysRemaining: number;
  intervalDays: number;
  nextEligibleDate: string | null;
  reasons: string[];
  disclaimer: string;
}

/**
 * Automatic preliminary donor eligibility check (90-day interval, age 18-65, weight >= 50kg).
 * Never claims final medical eligibility from form inputs alone.
 */
export function assessDonorEligibility(params: {
  age: number | null | undefined;
  weightKg: number | null | undefined;
  neverDonated?: boolean;
  lastDonationDate?: string | null;
  intervalDays?: number;
  nowDate?: Date;
}): DonorEligibilityAssessment {
  const intervalDays = params.intervalDays ?? 90;
  const nowDate = params.nowDate ?? new Date();
  const disclaimer =
    'Preliminary check only — final eligibility is determined by medical screening at the blood bank.';
  const reasons: string[] = [];

  if (params.age === null || params.age === undefined || params.weightKg === null || params.weightKg === undefined) {
    return {
      status: 'Medical Screening Required',
      daysSinceLastDonation: null,
      daysRemaining: 0,
      intervalDays,
      nextEligibleDate: null,
      reasons: ['Age and weight are required for preliminary eligibility assessment.'],
      disclaimer,
    };
  }

  let daysSinceLastDonation: number | null = null;
  let daysRemaining = 0;
  let nextEligibleDate: string | null = null;

  if (!params.neverDonated && params.lastDonationDate) {
    const last = new Date(params.lastDonationDate);
    if (!Number.isNaN(last.getTime())) {
      daysSinceLastDonation = Math.max(0, Math.floor((toUtcMidnightMs(nowDate) - toUtcMidnightMs(last)) / 86400000));
      const elig = calculateEligibility(params.lastDonationDate, intervalDays, nowDate);
      daysRemaining = elig.daysRemaining;
      nextEligibleDate = elig.nextEligibleDate;
      if (daysRemaining > 0) {
        reasons.push(
          `You are currently not eligible to donate blood. You must complete the mandatory ${intervalDays}-day interval after your previous donation (${daysRemaining} day(s) remaining until ${nextEligibleDate}).`,
        );
      }
    } else {
      reasons.push('Last donation date could not be verified.');
      return {
        status: 'Medical Screening Required',
        daysSinceLastDonation: null,
        daysRemaining: 0,
        intervalDays,
        nextEligibleDate: null,
        reasons,
        disclaimer,
      };
    }
  }

  if (params.age < 18 || params.age > 65) {
    reasons.push(`Age (${params.age}) is outside the standard 18–65 year donation range.`);
  }
  if (params.weightKg < 50) {
    reasons.push(`Weight (${params.weightKg} kg) is below the standard 50 kg minimum.`);
  }

  const status: DonorEligibilityStatus =
    reasons.length > 0 ? 'Temporarily Not Eligible' : 'Preliminary Eligible';

  return {
    status,
    daysSinceLastDonation,
    daysRemaining,
    intervalDays,
    nextEligibleDate,
    reasons,
    disclaimer,
  };
}

export function classifyStockLevel(units: number): StockLevel {
  if (units <= 0) return 'unavailable';
  if (units <= 3) return 'critical';
  if (units <= 10) return 'low';
  return 'sufficient';
}

export function computeExpiryStatus(
  expiryDate: string,
  nowDate: Date = new Date(),
): { status: ExpiryStatus; daysToExpiry: number } {
  const exp = new Date(expiryDate);
  const diffDays = Math.ceil((exp.getTime() - nowDate.getTime()) / 86400000);
  if (diffDays <= 0) return { status: 'expired', daysToExpiry: diffDays };
  if (diffDays <= 2) return { status: 'expiring_48h', daysToExpiry: diffDays };
  if (diffDays <= 7) return { status: 'expiring_7d', daysToExpiry: diffDays };
  return { status: 'fresh', daysToExpiry: diffDays };
}

/**
 * First Expiry First Out (FEFO): filters out expired batches and orders usable units
 * so blood banks allocate the soonest-expiring safe stock first.
 */
export function sortBatchesFEFO<T extends InventoryBatchLike>(
  batches: T[],
  includeExpired = false,
  nowDate: Date = new Date(),
): T[] {
  const nowMs = nowDate.getTime();
  return batches
    .filter((b) => {
      if (b.unitsAvailable <= 0) return false;
      if (includeExpired) return true;
      return new Date(b.expiryDate).getTime() > nowMs;
    })
    .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
}

export interface PriorityInput {
  hospitalVerified: boolean;
  reportedUrgency: 'Critical' | 'Urgent' | 'Scheduled';
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  availableStockUnits: number;
  nearestBankDistanceKm: number | null;
  acceptedDonors: number;
}

export function calculatePriorityScore(input: PriorityInput): {
  score: number;
  level: PriorityLevel;
} {
  let score = 0;
  if (input.reportedUrgency === 'Critical') score += input.hospitalVerified ? 45 : 30;
  else if (input.reportedUrgency === 'Urgent') score += 24;
  else score += 8;

  if (['O-', 'AB-', 'B-', 'A-'].includes(input.bloodGroup)) score += 16;
  score += Math.min(18, input.unitsNeeded * 4);

  if (input.availableStockUnits === 0) score += 18;
  else if (input.availableStockUnits < input.unitsNeeded) score += 12;

  if (input.nearestBankDistanceKm !== null && input.nearestBankDistanceKm > 15) {
    score += 10;
  }
  score -= Math.min(20, input.acceptedDonors * 6);

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const level: PriorityLevel =
    clamped >= 68 ? 'Critical' : clamped >= 45 ? 'High' : clamped >= 25 ? 'Medium' : 'Normal';
  return { score: clamped, level };
}

export function detectDuplicateRequest(
  candidate: {
    bloodGroup: BloodGroup;
    hospitalName: string;
    lat: number;
    lng: number;
    createdAtMs?: number;
  },
  existing: Array<{
    id: string;
    bloodGroup: BloodGroup;
    hospitalName: string;
    lat: number;
    lng: number;
    createdAt: string;
    status: string;
  }>,
  windowHours = 2,
): string | null {
  const cTime = candidate.createdAtMs ?? Date.now();
  const cHospital = candidate.hospitalName.trim().toLowerCase();

  for (const item of existing) {
    if (item.status !== 'Active') continue;
    if (item.bloodGroup !== candidate.bloodGroup) continue;
    const elapsedHrs = Math.abs(cTime - new Date(item.createdAt).getTime()) / 3600000;
    if (elapsedHrs > windowHours) continue;

    const sameHospital = item.hospitalName.trim().toLowerCase() === cHospital;
    const dist = haversineDistanceKm(
      { lat: candidate.lat, lng: candidate.lng },
      { lat: item.lat, lng: item.lng },
    );
    if (sameHospital || dist <= 0.35) {
      return item.id;
    }
  }
  return null;
}

export function suggestRedistributions(
  batches: InventoryBatchLike[],
  nowDate: Date = new Date(),
): Array<{
  fromBankId: string;
  toBankId: string;
  bloodGroup: BloodGroup;
  componentType: BloodComponentType;
  suggestedUnits: number;
  reason: string;
}> {
  const valid = sortBatchesFEFO(batches, false, nowDate);
  const byKey = new Map<string, Map<string, number>>();

  for (const b of valid) {
    const key = `${b.bloodGroup}|${b.componentType}`;
    const bankMap = byKey.get(key) ?? new Map<string, number>();
    bankMap.set(b.bloodBankId, (bankMap.get(b.bloodBankId) ?? 0) + b.unitsAvailable);
    byKey.set(key, bankMap);
  }

  const suggestions: Array<{
    fromBankId: string;
    toBankId: string;
    bloodGroup: BloodGroup;
    componentType: BloodComponentType;
    suggestedUnits: number;
    reason: string;
  }> = [];

  for (const [key, bankMap] of byKey.entries()) {
    const [bloodGroup, componentType] = key.split('|') as [BloodGroup, BloodComponentType];
    const entries = Array.from(bankMap.entries()).sort((a, b) => b[1] - a[1]);
    if (entries.length < 2) continue;
    const [topBank, topUnits] = entries[0];
    const [lowBank, lowUnits] = entries[entries.length - 1];
    if (topUnits >= 15 && lowUnits <= 3) {
      const transferUnits = Math.min(5, Math.floor((topUnits - lowUnits) / 2));
      if (transferUnits >= 2) {
        suggestions.push({
          fromBankId: topBank,
          toBankId: lowBank,
          bloodGroup,
          componentType,
          suggestedUnits: transferUnits,
          reason: `Surplus (${topUnits}u) can rebalance critical shortage (${lowUnits}u). Verify cold-chain & cross-match compliance.`,
        });
      }
    }
  }
  return suggestions;
}
