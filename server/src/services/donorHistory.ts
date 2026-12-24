import { assessDonorEligibility, type DonorEligibilityStatus } from './lifelink.js';
import type { BloodGroup } from './compatibility.js';

export type DonationStatus = 'Scheduled' | 'Completed' | 'Cancelled' | 'Rejected';

export interface DonationTransactionInput {
  donorId: string;
  bloodGroup: BloodGroup;
  facilityName: string;
  donationDate: string;
  status: DonationStatus;
  screeningOutcome?: 'pending' | 'cleared' | 'deferred';
  notes?: string;
}

export interface DonorHistorySummary {
  totalRegisteredDonors: number;
  totalSuccessfulDonations: number;
  currentlyEligibleDonors: number;
  temporarilyIneligibleDonors: number;
  activeEmergencyResponses: number;
}

export function generateUniqueDonorCode(seed?: string): string {
  const suffix = (seed || Math.random().toString(36).slice(2, 8)).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `BB-DNR-${datePart}-${suffix.padEnd(4, '0')}`;
}

export function detectProfileChangedFields(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown>,
): { eventType: 'registration' | 'profile_update' | 'blood_group_change' | 'contact_update'; changedFields: string[] } {
  if (!prev) {
    return { eventType: 'registration', changedFields: Object.keys(next) };
  }
  const changedFields = Object.keys(next).filter((k) => String(prev[k] ?? '') !== String(next[k] ?? ''));
  if (changedFields.includes('bloodGroup') || changedFields.includes('blood_group')) {
    return { eventType: 'blood_group_change', changedFields };
  }
  if (changedFields.includes('phone') || changedFields.includes('email') || changedFields.includes('city')) {
    return { eventType: 'contact_update', changedFields };
  }
  return { eventType: 'profile_update', changedFields };
}

/**
 * Only Completed donations update last_donation_date, total_successful_donations,
 * and trigger a 90-day eligibility recalculation.
 */
export function applyDonationOutcome(params: {
  currentLastDonationDate: string | null;
  currentSuccessfulCount: number;
  currentEligibilityStatus: DonorEligibilityStatus;
  age: number | null;
  weightKg: number | null;
  donation: DonationTransactionInput;
  nowDate?: Date;
}): {
  shouldUpdateDonorStats: boolean;
  nextLastDonationDate: string | null;
  nextSuccessfulCount: number;
  previousEligibilityStatus: DonorEligibilityStatus;
  newEligibility: ReturnType<typeof assessDonorEligibility>;
} {
  const nowDate = params.nowDate ?? new Date();
  if (params.donation.status !== 'Completed') {
    const unchangedElig = assessDonorEligibility({
      age: params.age,
      weightKg: params.weightKg,
      neverDonated: !params.currentLastDonationDate,
      lastDonationDate: params.currentLastDonationDate,
      nowDate,
    });
    return {
      shouldUpdateDonorStats: false,
      nextLastDonationDate: params.currentLastDonationDate,
      nextSuccessfulCount: params.currentSuccessfulCount,
      previousEligibilityStatus: params.currentEligibilityStatus,
      newEligibility: unchangedElig,
    };
  }

  const nextLastDonationDate =
    !params.currentLastDonationDate || params.donation.donationDate > params.currentLastDonationDate
      ? params.donation.donationDate
      : params.currentLastDonationDate;

  const newEligibility = assessDonorEligibility({
    age: params.age,
    weightKg: params.weightKg,
    neverDonated: false,
    lastDonationDate: nextLastDonationDate,
    nowDate,
  });

  return {
    shouldUpdateDonorStats: true,
    nextLastDonationDate,
    nextSuccessfulCount: params.currentSuccessfulCount + 1,
    previousEligibilityStatus: params.currentEligibilityStatus,
    newEligibility,
  };
}

export function maskDonorPhoneForPublic(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return 'Protected';
  return `••••••${digits.slice(-4)}`;
}

export function computeAdminDashboardSummary(
  donors: Array<{ eligibilityStatus: string; totalSuccessfulDonations: number }>,
  responses: Array<{ donorResponse: string; fulfilmentStatus: string }>,
): DonorHistorySummary {
  return {
    totalRegisteredDonors: donors.length,
    totalSuccessfulDonations: donors.reduce((acc, d) => acc + (d.totalSuccessfulDonations || 0), 0),
    currentlyEligibleDonors: donors.filter((d) => d.eligibilityStatus === 'Preliminary Eligible').length,
    temporarilyIneligibleDonors: donors.filter((d) => d.eligibilityStatus === 'Temporarily Not Eligible').length,
    activeEmergencyResponses: responses.filter(
      (r) => r.donorResponse === 'Accepted' && r.fulfilmentStatus === 'Pending',
    ).length,
  };
}
