import { BLOOD_GROUPS, type BloodGroup } from './compatibility.js';
import { isStockFresh } from './eraktkosh.js';
import { classifyGlobalFacility } from './globalFacilityVerification.js';

export const FACILITY_VERIFICATION_STATUSES = [
  'Verified',
  'Pending Verification',
  'Rejected',
  'Suspended',
] as const;

export type FacilityVerificationStatus = (typeof FACILITY_VERIFICATION_STATUSES)[number];

export const STOCK_AVAILABILITY_STATUSES = [
  'Live / Recently Updated',
  'Available',
  'Limited Stock',
  'Out of Stock',
  'Inventory Data Stale',
  'Inventory Not Verified',
  'Source Temporarily Unavailable',
] as const;

export type StockAvailabilityStatus = (typeof STOCK_AVAILABILITY_STATUSES)[number];

export const FACILITY_CATEGORY_BUCKETS = [
  'Government Blood Banks',
  'Other Verified Blood Banks',
  'Verified Hospital Blood Banks',
  'Verified Blood Storage Centres',
] as const;

export type FacilityCategoryBucket = (typeof FACILITY_CATEGORY_BUCKETS)[number];

export const MATRIX_COMPONENTS = [
  'Whole Blood',
  'Packed Red Blood Cells (PRBC)',
  'Fresh Frozen Plasma (FFP)',
  'Platelets',
  'Plasma',
  'Cryoprecipitate',
] as const;

export const MATRIX_BLOOD_COLUMNS = [
  'A+Ve',
  'A-Ve',
  'B+Ve',
  'B-Ve',
  'O+Ve',
  'O-Ve',
  'AB+Ve',
  'AB-Ve',
  'Oh+VE',
  'Oh-VE',
] as const;

export type MatrixBloodCol = (typeof MATRIX_BLOOD_COLUMNS)[number];

export interface StockMatrixRow {
  component: string;
  units: Record<MatrixBloodCol, number | null>;
}

export interface BloodGroupBreakdownRow {
  bloodGroup: BloodGroup;
  prbc: number | null;
  wholeBlood: number | null;
  platelets: number | null;
  plasma: number | null;
  ffp: number | null;
  cryoprecipitate: number | null;
}

export interface StockCentreRecord {
  id: string;
  name: string;
  address: string;
  state: string | null;
  district: string | null;
  city: string | null;
  category: string;
  categoryBucket: FacilityCategoryBucket;
  facilityKind?: 'hospital' | 'blood_bank';
  centreType: string;
  phone: string | null;
  email: string | null;
  lat: number;
  lng: number;
  distanceKm: number | null;
  bloodGroup: string;
  component: string;
  availableUnits: number | null;
  availabilityStatus: StockAvailabilityStatus;
  availabilityIndicator?:
    | 'High Availability'
    | 'Limited Availability'
    | 'Out of Stock'
    | 'Inventory Not Verified'
    | 'Inventory Data Stale';
  availabilitySummary: string;
  totalMatchingUnits: number | null;
  officialUpdatedAt: string | null;
  lastUpdatedAt: string | null;
  lastSyncedAt: string;
  dataSource: string;
  facilityVerificationStatus: FacilityVerificationStatus;
  verificationStatus: 'Verified Live' | 'Registered / Manual' | 'Unverified Directory';
  stockMatrix: StockMatrixRow[];
  bloodGroupBreakdown: BloodGroupBreakdownRow[];
}

export const INDIA_STATE_DISTRICTS: Record<string, string[]> = {
  'Andhra Pradesh': ['Anantapur', 'Chittoor', 'East Godavari', 'Guntur', 'Krishna', 'Kurnool', 'Nellore', 'Prakasam', 'Srikakulam', 'Visakhapatnam', 'Vizianagaram', 'West Godavari', 'YSR Kadapa'],
  'Arunachal Pradesh': ['Changlang', 'East Siang', 'Itanagar Capital Complex', 'Lohit', 'Papum Pare', 'Tawang', 'West Kameng'],
  'Assam': ['Cachar', 'Dibrugarh', 'Jorhat', 'Kamrup Metropolitan', 'Nagaon', 'Sivasagar', 'Sonitpur', 'Tinsukia'],
  'Bihar': ['Bhagalpur', 'Darbhanga', 'Gaya', 'Muzaffarpur', 'Nalanda', 'Patna', 'Purnia', 'Saran'],
  'Chhattisgarh': ['Bilaspur', 'Durg', 'Korba', 'Raigarh', 'Raipur', 'Rajnandgaon'],
  'Goa': ['North Goa', 'South Goa'],
  'Gujarat': ['Ahmedabad', 'Anand', 'Bhavnagar', 'Gandhinagar', 'Jamnagar', 'Rajkot', 'Surat', 'Vadodara'],
  'Haryana': ['Ambala', 'Faridabad', 'Gurugram', 'Hisar', 'Karnal', 'Panipat', 'Rohtak', 'Sonipat'],
  'Himachal Pradesh': ['Kangra', 'Kullu', 'Mandi', 'Shimla', 'Solan', 'Una'],
  'Jharkhand': ['Bokaro', 'Deoghar', 'Dhanbad', 'East Singhbhum', 'Hazaribagh', 'Ranchi'],
  'Karnataka': ['Ballari', 'Belagavi', 'Bengaluru Urban', 'Dakshina Kannada', 'Dharwad', 'Kalaburagi', 'Mysuru', 'Shivamogga', 'Udupi'],
  'Kerala': ['Alappuzha', 'Ernakulam', 'Kannur', 'Kollam', 'Kottayam', 'Kozhikode', 'Malappuram', 'Palakkad', 'Thiruvananthapuram', 'Thrissur'],
  'Madhya Pradesh': ['Bhopal', 'Gwalior', 'Indore', 'Jabalpur', 'Rewa', 'Sagar', 'Satna', 'Ujjain'],
  'Maharashtra': ['Ahmednagar', 'Amravati', 'Chhatrapati Sambhajinagar', 'Kolhapur', 'Mumbai City', 'Mumbai Suburban', 'Nagpur', 'Nashik', 'Pune', 'Solapur', 'Thane'],
  'Manipur': ['Bishnupur', 'Churachandpur', 'Imphal East', 'Imphal West', 'Thoubal'],
  'Meghalaya': ['East Khasi Hills', 'Ri Bhoi', 'West Garo Hills'],
  'Mizoram': ['Aizawl', 'Champhai', 'Lunglei'],
  'Nagaland': ['Dimapur', 'Kohima', 'Mokokchung'],
  'Odisha': ['Balasore', 'Cuttack', 'Ganjam', 'Khordha', 'Mayurbhanj', 'Puri', 'Sambalpur', 'Sundargarh'],
  'Punjab': ['Amritsar', 'Bathinda', 'Jalandhar', 'Ludhiana', 'Mohali', 'Patiala'],
  'Rajasthan': ['Ajmer', 'Alwar', 'Bikaner', 'Jaipur', 'Jodhpur', 'Kota', 'Udaipur'],
  'Sikkim': ['East Sikkim', 'South Sikkim', 'West Sikkim'],
  'Tamil Nadu': ['Chennai', 'Coimbatore', 'Erode', 'Kanchipuram', 'Madurai', 'Salem', 'Thanjavur', 'Tiruchirappalli', 'Tirunelveli', 'Vellore'],
  'Telangana': ['Adilabad', 'Hyderabad', 'Karimnagar', 'Khammam', 'Mahabubnagar', 'Medchal-Malkajgiri', 'Nalgonda', 'Nizamabad', 'Rangareddy', 'Warangal'],
  'Tripura': ['Dhalai', 'Gomati', 'North Tripura', 'West Tripura'],
  'Uttar Pradesh': ['Agra', 'Aligarh', 'Bareilly', 'Ghaziabad', 'Gorakhpur', 'Jhansi', 'Kanpur Nagar', 'Lucknow', 'Meerut', 'Prayagraj', 'Varanasi'],
  'Uttarakhand': ['Dehradun', 'Haridwar', 'Nainital', 'Udham Singh Nagar'],
  'West Bengal': ['Bankura', 'Darjeeling', 'Hooghly', 'Howrah', 'Kolkata', 'Murshidabad', 'North 24 Parganas', 'Paschim Bardhaman', 'Purba Medinipur', 'Siliguri'],
  'Andaman and Nicobar Islands': ['Nicobar', 'North and Middle Andaman', 'South Andaman'],
  'Chandigarh': ['Chandigarh'],
  'Dadra and Nagar Haveli and Daman and Diu': ['Dadra and Nagar Haveli', 'Daman', 'Diu'],
  'Delhi': ['Central Delhi', 'East Delhi', 'New Delhi', 'North Delhi', 'South Delhi', 'West Delhi'],
  'Jammu and Kashmir': ['Anantnag', 'Baramulla', 'Jammu', 'Kathua', 'Srinagar', 'Udhampur'],
  'Ladakh': ['Kargil', 'Leh'],
  'Lakshadweep': ['Lakshadweep'],
  'Puducherry': ['Karaikal', 'Mahe', 'Puducherry', 'Yanam'],
};

export const ALL_INDIA_STATES_UTS = Object.keys(INDIA_STATE_DISTRICTS);

export function mapGroupToCol(bg: string): MatrixBloodCol | null {
  const m: Record<string, MatrixBloodCol> = {
    'A+': 'A+Ve',
    'A-': 'A-Ve',
    'B+': 'B+Ve',
    'B-': 'B-Ve',
    'O+': 'O+Ve',
    'O-': 'O-Ve',
    'AB+': 'AB+Ve',
    'AB-': 'AB-Ve',
    'Oh+': 'Oh+VE',
    'Oh-': 'Oh-VE',
  };
  return m[bg] ?? null;
}

export function normalizeComponentLabel(raw: string): string {
  const low = raw.trim().toLowerCase();
  if (low === 'prbc' || low.includes('packed red')) return 'Packed Red Blood Cells (PRBC)';
  if (low === 'ffp' || low.includes('fresh frozen')) return 'Fresh Frozen Plasma (FFP)';
  if (low === 'whole blood') return 'Whole Blood';
  if (low === 'platelets') return 'Platelets';
  if (low === 'plasma') return 'Plasma';
  if (low === 'cryoprecipitate') return 'Cryoprecipitate';
  return raw.trim();
}

export function emptyMatrixRow(component: string): StockMatrixRow {
  return {
    component,
    units: {
      'A+Ve': null,
      'A-Ve': null,
      'B+Ve': null,
      'B-Ve': null,
      'O+Ve': null,
      'O-Ve': null,
      'AB+Ve': null,
      'AB-Ve': null,
      'Oh+VE': null,
      'Oh-VE': null,
    },
  };
}

/**
 * Classifies facility verification independently from inventory verification.
 */
export function classifyFacilityVerificationStatus(params: {
  verified?: boolean | null;
  verificationStatus?: string | null;
  hasLicenseNumber?: boolean;
  hasOfficialRegistryId?: boolean;
}): FacilityVerificationStatus {
  const raw = (params.verificationStatus || '').trim().toLowerCase();
  if (raw === 'suspended') return 'Suspended';
  if (raw === 'rejected') return 'Rejected';
  if (raw === 'verified' || params.verified || params.hasLicenseNumber || params.hasOfficialRegistryId) {
    return 'Verified';
  }
  return 'Pending Verification';
}

/**
 * Deduplicates facility records by normalized name + coordinates or ID,
 * preferring verified/live records over directory entries.
 */
export function deduplicateStockCentres(centres: StockCentreRecord[]): StockCentreRecord[] {
  const byKey = new Map<string, StockCentreRecord>();
  const score = (c: StockCentreRecord) =>
    (c.facilityVerificationStatus === 'Verified' ? 100 : 0) +
    (c.dataSource === 'eraktkosh' || c.dataSource === 'uhi' ? 50 : c.dataSource === 'lifelink_db' ? 30 : 0) +
    (c.availableUnits !== null ? 10 : 0);

  for (const c of centres) {
    const key = `${c.name.trim().toLowerCase()}:${c.lat.toFixed(3)}:${c.lng.toFixed(3)}`;
    const existing = byKey.get(key);
    if (!existing || score(c) > score(existing)) {
      byKey.set(key, c);
    }
  }
  return Array.from(byKey.values());
}
/**
 * Classifies inventory into strict BloodBee stock statuses.
 * Missing stock (null/undefined) is NEVER treated as 0 (Out of Stock),
 * and stale timestamps are NEVER treated as live.
 */
export function classifyStockAvailabilityStatus(params: {
  verified: boolean;
  availableUnits: number | null | undefined;
  officialUpdatedAt: string | null | undefined;
  maxAgeMinutes?: number;
  nowMs?: number;
  sourceTemporarilyUnavailable?: boolean;
}): StockAvailabilityStatus {
  if (params.sourceTemporarilyUnavailable) return 'Source Temporarily Unavailable';
  if (!params.verified || params.availableUnits === null || params.availableUnits === undefined) {
    return 'Inventory Not Verified';
  }
  if (!isStockFresh(params.officialUpdatedAt, params.maxAgeMinutes, params.nowMs)) {
    return 'Inventory Data Stale';
  }
  if (params.availableUnits <= 0) return 'Out of Stock';
  if (params.availableUnits <= 4) return 'Limited Stock';
  return 'Available';
}

export function mapFacilityCategoryBucket(params: {
  category?: string | null;
  centreType?: string | null;
  name: string;
}): FacilityCategoryBucket {
  const cat = (params.category || '').toLowerCase();
  const cType = (params.centreType || '').toLowerCase();
  const name = params.name.toLowerCase();

  if (cType.includes('storage') || name.includes('storage centre') || name.includes('storage center')) {
    return 'Verified Blood Storage Centres';
  }
  if (cat.includes('gov') || cat.includes('public') || name.includes('govt') || name.includes('government') || name.includes('district hospital blood')) {
    return 'Government Blood Banks';
  }
  if (
    cType.includes('hospital') ||
    cat.includes('hospital') ||
    name.includes('hospital blood bank') ||
    (name.includes('hospital') && name.includes('blood'))
  ) {
    return 'Verified Hospital Blood Banks';
  }
  return 'Other Verified Blood Banks';
}

/**
 * Checks if a directory listing is an eligible blood-service facility (excluding ordinary hospitals).
 */
export function isEligibleVerifiedBloodFacility(params: {
  name: string;
  hasOfficialRegistryId: boolean;
  hasLicenseNumber: boolean;
  hasAdminVerification: boolean;
  isHospitalBloodBankConfirmed: boolean;
  isStorageCentreConfirmed: boolean;
  verificationStatus?: string | null;
}): boolean {
  const res = classifyGlobalFacility({
    facilityName: params.name,
    hasOfficialRegistryId: params.hasOfficialRegistryId,
    hasLicenseNumber: params.hasLicenseNumber,
    hasAdminVerification: params.hasAdminVerification,
    isHospitalBloodBankConfirmed: params.isHospitalBloodBankConfirmed,
    isStorageCentreConfirmed: params.isStorageCentreConfirmed,
    verificationStatus: params.verificationStatus,
  });
  return res.eligibleForPatientSearch;
}

/**
 * Builds the 8 blood-group × component breakdown strictly from actual source matrix rows.
 */
export function buildBloodGroupBreakdown(stockMatrix: StockMatrixRow[]): BloodGroupBreakdownRow[] {
  const findVal = (compAliases: string[], col: MatrixBloodCol): number | null => {
    for (const row of stockMatrix) {
      const norm = normalizeComponentLabel(row.component).toLowerCase();
      if (compAliases.some((a) => norm === a.toLowerCase())) {
        return row.units[col];
      }
    }
    return null;
  };

  return BLOOD_GROUPS.map((bg) => {
    const col = mapGroupToCol(bg)!;
    const ffpVal = findVal(['Fresh Frozen Plasma (FFP)', 'FFP'], col);
    const plasmaVal = findVal(['Plasma'], col);
    return {
      bloodGroup: bg,
      prbc: findVal(['Packed Red Blood Cells (PRBC)', 'PRBC'], col),
      wholeBlood: findVal(['Whole Blood'], col),
      platelets: findVal(['Platelets'], col),
      plasma: plasmaVal ?? ffpVal,
      ffp: ffpVal,
      cryoprecipitate: findVal(['Cryoprecipitate'], col),
    };
  });
}

const STATUS_RANK: Record<StockAvailabilityStatus, number> = {
  'Live / Recently Updated': 6,
  'Available': 5,
  'Limited Stock': 4,
  'Out of Stock': 3,
  'Inventory Data Stale': 2,
  'Inventory Not Verified': 1,
  'Source Temporarily Unavailable': 0,
};

export interface SearchDiagnostics {
  sourceRecordsReceived: number;
  recordsProcessed: number;
  verifiedRecords: number;
  excludedRecords: number;
  exclusionReasons: Record<string, number>;
  pagesFetched: number;
}

export function classifyAvailabilityIndicator(
  status: StockAvailabilityStatus,
  units: number | null | undefined,
): 'High Availability' | 'Limited Availability' | 'Out of Stock' | 'Inventory Not Verified' | 'Inventory Data Stale' {
  if (status === 'Inventory Data Stale') return 'Inventory Data Stale';
  if (status === 'Inventory Not Verified' || status === 'Source Temporarily Unavailable') {
    return 'Inventory Not Verified';
  }
  if (status === 'Out of Stock' || units === 0) return 'Out of Stock';
  if (units !== null && units !== undefined && units >= 5) return 'High Availability';
  return 'Limited Availability';
}

export function inferFacilityKind(c: Pick<StockCentreRecord, 'categoryBucket' | 'centreType' | 'name'>): 'hospital' | 'blood_bank' {
  if (c.categoryBucket === 'Verified Hospital Blood Banks') return 'hospital';
  const t = c.centreType.toLowerCase();
  if (t.includes('hospital')) return 'hospital';
  return 'blood_bank';
}

export function partitionAndRankStockCentres(
  centres: StockCentreRecord[],
  filters: StockSearchFilterParams & { facilityTab?: 'all' | 'hospital' | 'blood_bank' },
): {
  allFiltered: StockCentreRecord[];
  rankedVerifiedCentres: StockCentreRecord[];
  unverifiedStockCentres: StockCentreRecord[];
  counts: { all: number; hospitals: number; bloodBanks: number };
} {
  const ordered = filterAndSortStockCentres(centres, { ...filters, sortBy: filters.sortBy || 'availability' });
  const enriched = ordered.map((c) => {
    const kind = c.facilityKind ?? inferFacilityKind(c);
    const indicator = c.availabilityIndicator ?? classifyAvailabilityIndicator(c.availabilityStatus, c.availableUnits);
    return { ...c, facilityKind: kind, availabilityIndicator: indicator };
  });

  const counts = {
    all: enriched.length,
    hospitals: enriched.filter((c) => c.facilityKind === 'hospital').length,
    bloodBanks: enriched.filter((c) => c.facilityKind === 'blood_bank').length,
  };

  const tab = filters.facilityTab || 'all';
  const tabFiltered =
    tab === 'all' ? enriched : enriched.filter((c) => c.facilityKind === tab);

  const isLiveVerifiedStock = (c: StockCentreRecord) =>
    c.availabilityStatus === 'Available' ||
    c.availabilityStatus === 'Live / Recently Updated' ||
    c.availabilityStatus === 'Limited Stock' ||
    c.availabilityStatus === 'Out of Stock';

  const rankedVerifiedCentres = tabFiltered.filter(isLiveVerifiedStock);
  const unverifiedStockCentres = tabFiltered.filter((c) => !isLiveVerifiedStock(c));

  // Enforce exact 1. Highest units -> 2. Most recently updated -> 3. Distance for rankedVerifiedCentres
  if ((filters.sortBy || 'availability') === 'availability') {
    rankedVerifiedCentres.sort((a, b) => {
      const unitsDiff = (b.availableUnits ?? -1) - (a.availableUnits ?? -1);
      if (unitsDiff !== 0) return unitsDiff;
      const tA = a.officialUpdatedAt ? new Date(a.officialUpdatedAt).getTime() : 0;
      const tB = b.officialUpdatedAt ? new Date(b.officialUpdatedAt).getTime() : 0;
      if (tB !== tA) return tB - tA;
      return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
    });
  }

  return {
    allFiltered: tabFiltered,
    rankedVerifiedCentres,
    unverifiedStockCentres,
    counts,
  };
}

export interface StockSearchFilterParams {
  state?: string;
  district?: string;
  bloodCentre?: string;
  categoryBucket?: FacilityCategoryBucket | 'All';
  includeUnverified?: boolean;
  sortBy?: 'nearest' | 'availability' | 'latest' | 'name';
}

export function filterAndSortStockCentres(
  centres: StockCentreRecord[],
  filters: StockSearchFilterParams,
): StockCentreRecord[] {
  const stateLow = (filters.state || '').trim().toLowerCase();
  const distLow = (filters.district || '').trim().toLowerCase();
  const centreLow = (filters.bloodCentre || '').trim().toLowerCase();
  const catFilter = filters.categoryBucket && filters.categoryBucket !== 'All' ? filters.categoryBucket : null;
  const includeUnverified = Boolean(filters.includeUnverified);

  const deduped = deduplicateStockCentres(centres);

  const filtered = deduped.filter((c) => {
    if (!includeUnverified && c.facilityVerificationStatus !== 'Verified') return false;
    if (stateLow && c.state && !c.state.toLowerCase().includes(stateLow)) return false;
    if (distLow && c.district && !c.district.toLowerCase().includes(distLow)) return false;
    if (centreLow && !`${c.name} ${c.address} ${c.city || ''}`.toLowerCase().includes(centreLow)) return false;
    if (catFilter && c.categoryBucket !== catFilter) return false;
    return true;
  });

  const sortBy = filters.sortBy || 'availability';
  filtered.sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name);
    if (sortBy === 'availability') {
      const rankDiff = STATUS_RANK[b.availabilityStatus] - STATUS_RANK[a.availabilityStatus];
      if (rankDiff !== 0) return rankDiff;
      const unitsDiff = (b.availableUnits ?? -1) - (a.availableUnits ?? -1);
      if (unitsDiff !== 0) return unitsDiff;
      const tA = a.officialUpdatedAt ? new Date(a.officialUpdatedAt).getTime() : 0;
      const tB = b.officialUpdatedAt ? new Date(b.officialUpdatedAt).getTime() : 0;
      if (tB !== tA) return tB - tA;
      return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
    }
    if (sortBy === 'latest') {
      const tA = a.officialUpdatedAt ? new Date(a.officialUpdatedAt).getTime() : 0;
      const tB = b.officialUpdatedAt ? new Date(b.officialUpdatedAt).getTime() : 0;
      if (tB !== tA) return tB - tA;
      return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
    }
    return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
  });

  return filtered;
}
