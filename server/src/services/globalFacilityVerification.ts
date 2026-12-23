export type GlobalVerificationLevel =
  | 'LEVEL_1_BLOOD_BANK'
  | 'LEVEL_2_HOSPITAL_BLOOD_BANK'
  | 'LEVEL_3_BLOOD_STORAGE_CENTRE'
  | 'UNVERIFIED';

export type GlobalFacilityCategory =
  | 'Registered Blood Bank'
  | 'Licensed Blood Centre'
  | 'Verified Hospital Blood Bank'
  | 'Verified Blood Storage Centre'
  | 'Confirmed Blood-Supply Hospital'
  | 'Unverified Facility';

export type GlobalInventoryStatus =
  | 'Verified Inventory Available'
  | 'Verified Limited Stock'
  | 'Verified Out of Stock'
  | 'Inventory Not Connected'
  | 'Inventory Data Stale'
  | 'Inventory Temporarily Unavailable';

export interface CountryRegistryInfo {
  countryCode: string;
  countryName: string;
  authority: string;
  registryUrl: string | null;
  liveApiConnected: boolean;
  coverageNote: string;
}

const EXCLUDED_KEYWORDS = [
  'dental',
  'dentist',
  'orthodontic',
  'eye hospital',
  'eye clinic',
  'eye care',
  'ophthalm',
  'veterinary',
  'vet clinic',
  'animal hospital',
  'pet clinic',
  'diagnostic lab',
  'diagnostics',
  'pathology',
  'imaging centre',
  'scan centre',
  'pharmacy',
  'chemist',
  'medical store',
  'physiotherapy',
  'homeopathy',
  'ayurvedic clinic',
  'blood donation camp',
  'mobile camp',
];

const COUNTRY_REGISTRIES: Record<string, CountryRegistryInfo> = {
  IN: {
    countryCode: 'IN',
    countryName: 'India',
    authority: 'e-RaktKosh (MoHFW) / State Blood Transfusion Councils',
    registryUrl: 'https://eraktkosh.mohfw.gov.in/',
    liveApiConnected: false,
    coverageNote: 'Authorized e-RaktKosh / UHI credentials required for automated live inventory sync.',
  },
  GB: {
    countryCode: 'GB',
    countryName: 'United Kingdom',
    authority: 'NHS Blood and Transplant (NHSBT)',
    registryUrl: 'https://www.blood.co.uk/',
    liveApiConnected: false,
    coverageNote: 'Public stock API unavailable; only independently verified blood centres are shown.',
  },
  US: {
    countryCode: 'US',
    countryName: 'United States',
    authority: 'FDA Blood Establishment Registration / AABB',
    registryUrl: 'https://www.fda.gov/vaccines-blood-biologics/blood-establishment-registration',
    liveApiConnected: false,
    coverageNote: 'No unified federal live stock API; facility verification uses registered/admin-verified records.',
  },
  CA: {
    countryCode: 'CA',
    countryName: 'Canada',
    authority: 'Canadian Blood Services / Héma-Québec',
    registryUrl: 'https://www.blood.ca/',
    liveApiConnected: false,
    coverageNote: 'Verification coverage depends on authorized regional blood-service records.',
  },
  AU: {
    countryCode: 'AU',
    countryName: 'Australia',
    authority: 'Australian Red Cross Lifeblood',
    registryUrl: 'https://www.lifeblood.com.au/',
    liveApiConnected: false,
    coverageNote: 'Verification coverage depends on authorized Lifeblood / state hospital records.',
  },
  SG: {
    countryCode: 'SG',
    countryName: 'Singapore',
    authority: 'Health Sciences Authority (HSA) Bloodbank',
    registryUrl: 'https://www.hsa.gov.sg/blood-donation',
    liveApiConnected: false,
    coverageNote: 'Only verified HSA / hospital blood-bank centres are eligible.',
  },
};

export function getCountryRegistryMetadata(countryCode?: string | null): CountryRegistryInfo {
  const code = (countryCode || '').trim().toUpperCase();
  if (code && COUNTRY_REGISTRIES[code]) {
    return COUNTRY_REGISTRIES[code];
  }
  return {
    countryCode: code || 'INTL',
    countryName: code || 'International',
    authority: 'National Blood Service / WHO & ISBT Standards',
    registryUrl: 'https://www.who.int/health-topics/blood-safety',
    liveApiConnected: false,
    coverageNote:
      'Verification coverage in this country is limited to independently verified BloodBee / authorized registry facilities.',
  };
}

/**
 * Strict exclusion check: dental, eye, veterinary, diagnostic labs, pharmacies,
 * and temporary blood donation camps are ALWAYS excluded unless independently verified
 * as permanent blood-service facilities.
 */
export function isExcludedNonBloodFacility(
  facilityName: string,
  hasIndependentBloodVerification: boolean = false,
): boolean {
  if (hasIndependentBloodVerification) return false;
  const low = facilityName.trim().toLowerCase();
  return EXCLUDED_KEYWORDS.some((kw) => low.includes(kw));
}

export interface VerificationEvidenceInput {
  facilityName: string;
  hasOfficialRegistryId: boolean;
  hasLicenseNumber: boolean;
  hasAdminVerification: boolean;
  isHospitalBloodBankConfirmed: boolean;
  isStorageCentreConfirmed: boolean;
  verificationStatus?: string | null;
  expiresAt?: string | null;
}

export function classifyGlobalFacility(
  input: VerificationEvidenceInput,
  nowMs: number = Date.now(),
): {
  verificationLevel: GlobalVerificationLevel;
  facilityCategory: GlobalFacilityCategory;
  eligibleForPatientSearch: boolean;
  reason: string;
} {
  const status = (input.verificationStatus || 'unverified').toLowerCase();
  if (status === 'suspended' || status === 'rejected' || status === 'duplicate') {
    return {
      verificationLevel: 'UNVERIFIED',
      facilityCategory: 'Unverified Facility',
      eligibleForPatientSearch: false,
      reason: `Facility status is ${status}.`,
    };
  }
  if (input.expiresAt) {
    const expMs = new Date(input.expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs < nowMs) {
      return {
        verificationLevel: 'UNVERIFIED',
        facilityCategory: 'Unverified Facility',
        eligibleForPatientSearch: false,
        reason: 'Facility blood-bank registration has expired.',
      };
    }
  }

  const hasIndependentEvidence =
    status === 'verified' ||
    input.hasOfficialRegistryId ||
    input.hasLicenseNumber ||
    input.hasAdminVerification;

  if (isExcludedNonBloodFacility(input.facilityName, hasIndependentEvidence)) {
    return {
      verificationLevel: 'UNVERIFIED',
      facilityCategory: 'Unverified Facility',
      eligibleForPatientSearch: false,
      reason: 'Excluded non-blood-service healthcare facility.',
    };
  }

  // OSM tags or facility names alone NEVER qualify!
  if (!hasIndependentEvidence) {
    return {
      verificationLevel: 'UNVERIFIED',
      facilityCategory: 'Unverified Facility',
      eligibleForPatientSearch: false,
      reason: 'Insufficient independent evidence of blood-bank or blood-storage licensing.',
    };
  }

  if (input.isStorageCentreConfirmed) {
    return {
      verificationLevel: 'LEVEL_3_BLOOD_STORAGE_CENTRE',
      facilityCategory: 'Verified Blood Storage Centre',
      eligibleForPatientSearch: true,
      reason: 'Verified Blood Storage Centre.',
    };
  }

  if (input.isHospitalBloodBankConfirmed) {
    return {
      verificationLevel: 'LEVEL_2_HOSPITAL_BLOOD_BANK',
      facilityCategory: 'Verified Hospital Blood Bank',
      eligibleForPatientSearch: true,
      reason: 'Independently confirmed Hospital Blood Bank.',
    };
  }

  return {
    verificationLevel: 'LEVEL_1_BLOOD_BANK',
    facilityCategory: input.hasLicenseNumber ? 'Licensed Blood Centre' : 'Registered Blood Bank',
    eligibleForPatientSearch: true,
    reason: 'Confirmed registered or licensed Blood Bank.',
  };
}

/**
 * Keeps facility verification completely separate from inventory verification.
 */
export function classifyGlobalInventoryStatus(params: {
  connected: boolean;
  temporarilyUnavailable?: boolean;
  availableUnits: number | null | undefined;
  isFresh: boolean;
}): GlobalInventoryStatus {
  if (params.temporarilyUnavailable) return 'Inventory Temporarily Unavailable';
  if (!params.connected) return 'Inventory Not Connected';
  if (!params.isFresh) return 'Inventory Data Stale';
  if (params.availableUnits === null || params.availableUnits === undefined) {
    return 'Inventory Not Connected';
  }
  if (params.availableUnits <= 0) return 'Verified Out of Stock';
  if (params.availableUnits <= 4) return 'Verified Limited Stock';
  return 'Verified Inventory Available';
}
