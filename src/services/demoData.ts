import type {
  AuditLogEntry,
  BankDirectoryRecord,
  CampaignItem,
  HospitalRecord,
  InventoryBatch,
  LiveDonorRecord,
  LiveDonorResponse,
  PlatformEmergencyRequest,
  StockTransfer,
} from '../types/platform';

function isoOffsetDays(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

function isoOffsetMinutes(minutes: number): string {
  return new Date(Date.now() + minutes * 60000).toISOString();
}

export const DEMO_BANKS: BankDirectoryRecord[] = [
  {
    id: 'demo-bank-1',
    name: 'Metro Central Blood Bank (DEMO)',
    city: 'Hyderabad',
    address: 'Plot 14, Health Corridor (Demo Record)',
    phone: '+91-000-000-0101',
    verified: true,
  },
  {
    id: 'demo-bank-2',
    name: 'CareFirst Transfusion Center (DEMO)',
    city: 'Secunderabad',
    address: '82 Jubilee Avenue (Demo Record)',
    phone: '+91-000-000-0102',
    verified: true,
  },
  {
    id: 'demo-bank-3',
    name: 'RedHope Regional Blood Hub (DEMO)',
    city: 'Gachibowli',
    address: 'Financial District Med Park (Demo Record)',
    phone: '+91-000-000-0103',
    verified: false,
  },
];

export const DEMO_HOSPITALS: HospitalRecord[] = [
  {
    id: 'demo-hosp-1',
    name: 'City Trauma & Cardiac Hospital (DEMO)',
    city: 'Hyderabad',
    address: 'Emergency Wing B (Demo Record)',
    verified: true,
    activeRequests: 2,
    phone: '+91-000-000-0201',
  },
  {
    id: 'demo-hosp-2',
    name: 'Sunrise Multi-Specialty Hospital (DEMO)',
    city: 'Secunderabad',
    address: 'Station Road Campus (Demo Record)',
    verified: true,
    activeRequests: 1,
    phone: '+91-000-000-0202',
  },
  {
    id: 'demo-hosp-3',
    name: 'Unity Community Clinic (DEMO)',
    city: 'Gachibowli',
    address: 'West Ring Road (Demo Record)',
    verified: false,
    activeRequests: 0,
    phone: '+91-000-000-0203',
  },
];

export const DEMO_INVENTORY_BATCHES: InventoryBatch[] = [
  { id: 'b-1', batchCode: 'LL-O-NEG-104', bloodBankId: 'demo-bank-1', bloodBankName: 'Metro Central Blood Bank (DEMO)', city: 'Hyderabad', bloodGroup: 'O-', componentType: 'Whole Blood', unitsAvailable: 2, collectionDate: isoOffsetDays(-30), expiryDate: isoOffsetDays(2), status: 'available', lastUpdated: isoOffsetMinutes(-12), isDemo: true },
  { id: 'b-2', batchCode: 'LL-O-POS-210', bloodBankId: 'demo-bank-1', bloodBankName: 'Metro Central Blood Bank (DEMO)', city: 'Hyderabad', bloodGroup: 'O+', componentType: 'PRBC', unitsAvailable: 18, collectionDate: isoOffsetDays(-12), expiryDate: isoOffsetDays(30), status: 'available', lastUpdated: isoOffsetMinutes(-20), isDemo: true },
  { id: 'b-3', batchCode: 'LL-A-POS-308', bloodBankId: 'demo-bank-1', bloodBankName: 'Metro Central Blood Bank (DEMO)', city: 'Hyderabad', bloodGroup: 'A+', componentType: 'Platelets', unitsAvailable: 6, collectionDate: isoOffsetDays(-3), expiryDate: isoOffsetDays(2), status: 'available', lastUpdated: isoOffsetMinutes(-35), isDemo: true },
  { id: 'b-4', batchCode: 'LL-B-NEG-411', bloodBankId: 'demo-bank-2', bloodBankName: 'CareFirst Transfusion Center (DEMO)', city: 'Secunderabad', bloodGroup: 'B-', componentType: 'Whole Blood', unitsAvailable: 1, collectionDate: isoOffsetDays(-28), expiryDate: isoOffsetDays(6), status: 'available', lastUpdated: isoOffsetMinutes(-18), isDemo: true },
  { id: 'b-5', batchCode: 'LL-O-POS-225', bloodBankId: 'demo-bank-2', bloodBankName: 'CareFirst Transfusion Center (DEMO)', city: 'Secunderabad', bloodGroup: 'O+', componentType: 'PRBC', unitsAvailable: 2, collectionDate: isoOffsetDays(-20), expiryDate: isoOffsetDays(18), status: 'available', lastUpdated: isoOffsetMinutes(-9), isDemo: true },
  { id: 'b-6', batchCode: 'LL-AB-POS-502', bloodBankId: 'demo-bank-2', bloodBankName: 'CareFirst Transfusion Center (DEMO)', city: 'Secunderabad', bloodGroup: 'AB+', componentType: 'Plasma', unitsAvailable: 14, collectionDate: isoOffsetDays(-40), expiryDate: isoOffsetDays(180), status: 'available', lastUpdated: isoOffsetMinutes(-50), isDemo: true },
  { id: 'b-7', batchCode: 'LL-A-NEG-601', bloodBankId: 'demo-bank-3', bloodBankName: 'RedHope Regional Blood Hub (DEMO)', city: 'Gachibowli', bloodGroup: 'A-', componentType: 'Whole Blood', unitsAvailable: 9, collectionDate: isoOffsetDays(-16), expiryDate: isoOffsetDays(20), status: 'available', lastUpdated: isoOffsetMinutes(-65), isDemo: true },
  { id: 'b-8', batchCode: 'LL-AB-NEG-719', bloodBankId: 'demo-bank-1', bloodBankName: 'Metro Central Blood Bank (DEMO)', city: 'Hyderabad', bloodGroup: 'AB-', componentType: 'PRBC', unitsAvailable: 3, collectionDate: isoOffsetDays(-24), expiryDate: isoOffsetDays(11), status: 'available', lastUpdated: isoOffsetMinutes(-42), isDemo: true },
  { id: 'b-9', batchCode: 'LL-B-POS-804', bloodBankId: 'demo-bank-3', bloodBankName: 'RedHope Regional Blood Hub (DEMO)', city: 'Gachibowli', bloodGroup: 'B+', componentType: 'Whole Blood', unitsAvailable: 15, collectionDate: isoOffsetDays(-10), expiryDate: isoOffsetDays(25), status: 'available', lastUpdated: isoOffsetMinutes(-15), isDemo: true },
  { id: 'b-10', batchCode: 'LL-EXP-009', bloodBankId: 'demo-bank-2', bloodBankName: 'CareFirst Transfusion Center (DEMO)', city: 'Secunderabad', bloodGroup: 'A+', componentType: 'Platelets', unitsAvailable: 4, collectionDate: isoOffsetDays(-8), expiryDate: isoOffsetDays(-2), status: 'expired', lastUpdated: isoOffsetMinutes(-300), isDemo: true },
];

export const DEMO_DONORS: LiveDonorRecord[] = [
  { id: 'd-1', fullName: 'Aarav N. (DEMO)', bloodGroup: 'O-', city: 'Hyderabad', distanceKm: 2.1, approxLat: 17.42, approxLng: 78.46, lastDonationDate: isoOffsetDays(-122), available: true, verified: true, donationsCompleted: 6, responsesAccepted: 5, totalInvitations: 6, age: 29, phoneMasked: '+91-98****1201', isDemo: true },
  { id: 'd-2', fullName: 'Priya S. (DEMO)', bloodGroup: 'O-', rarePhenotype: 'Rh-null watch', city: 'Secunderabad', distanceKm: 4.6, approxLat: 17.44, approxLng: 78.49, lastDonationDate: isoOffsetDays(-145), available: true, verified: true, donationsCompleted: 9, responsesAccepted: 8, totalInvitations: 10, age: 31, phoneMasked: '+91-98****3342', isDemo: true },
  { id: 'd-3', fullName: 'Rohan K. (DEMO)', bloodGroup: 'A+', city: 'Hyderabad', distanceKm: 3.4, approxLat: 17.40, approxLng: 78.44, lastDonationDate: isoOffsetDays(-42), available: true, verified: true, donationsCompleted: 4, responsesAccepted: 3, totalInvitations: 4, age: 26, phoneMasked: '+91-97****8810', isDemo: true },
  { id: 'd-4', fullName: 'Meera R. (DEMO)', bloodGroup: 'AB-', city: 'Gachibowli', distanceKm: 8.2, approxLat: 17.43, approxLng: 78.36, lastDonationDate: isoOffsetDays(-108), available: true, verified: true, donationsCompleted: 5, responsesAccepted: 4, totalInvitations: 5, age: 34, phoneMasked: '+91-99****5411', isDemo: true },
  { id: 'd-5', fullName: 'Vikram T. (DEMO)', bloodGroup: 'B-', rarePhenotype: 'Kell-neg', city: 'Hyderabad', distanceKm: 6.5, approxLat: 17.38, approxLng: 78.47, lastDonationDate: isoOffsetDays(-180), available: true, verified: false, donationsCompleted: 2, responsesAccepted: 2, totalInvitations: 3, age: 24, phoneMasked: '+91-96****2278', isDemo: true },
  { id: 'd-6', fullName: 'Ananya D. (DEMO)', bloodGroup: 'O+', city: 'Secunderabad', distanceKm: 1.8, approxLat: 17.45, approxLng: 78.48, lastDonationDate: isoOffsetDays(-98), available: true, verified: true, donationsCompleted: 7, responsesAccepted: 6, totalInvitations: 7, age: 28, phoneMasked: '+91-91****6090', isDemo: true },
];

export const DEMO_REQUESTS: PlatformEmergencyRequest[] = [
  {
    id: 'req-demo-1',
    patientLabel: 'Trauma Case #408 (DEMO)',
    bloodGroup: 'O-',
    componentType: 'Whole Blood',
    unitsRequired: 3,
    unitsFulfilled: 1,
    hospitalName: 'City Trauma & Cardiac Hospital (DEMO)',
    city: 'Hyderabad',
    locationText: 'Emergency Wing B, Hyderabad',
    reportedUrgency: 'Critical',
    priorityLevel: 'Critical',
    priorityScore: 86,
    hospitalVerified: true,
    contactMasked: '+91-040****0201',
    status: 'Matched',
    searchRadiusKm: 10,
    notificationsSent: 14,
    createdAt: isoOffsetMinutes(-38),
    isDemo: true,
    timeline: [
      { id: 'tl-1', requestId: 'req-demo-1', title: 'Emergency request created', description: '3 units of O- Whole Blood requested.', actorRole: 'patient', timestamp: isoOffsetMinutes(-38) },
      { id: 'tl-2', requestId: 'req-demo-1', title: 'Hospital verification completed', description: 'Duty officer validated critical urgency.', actorRole: 'admin', timestamp: isoOffsetMinutes(-34) },
      { id: 'tl-3', requestId: 'req-demo-1', title: 'Nearby blood banks notified', description: '3 registered banks alerted within 10 km.', actorRole: 'system', timestamp: isoOffsetMinutes(-33) },
      { id: 'tl-4', requestId: 'req-demo-1', title: 'Eligible donors identified', description: '14 consenting O- donors notified on radar.', actorRole: 'system', timestamp: isoOffsetMinutes(-31) },
      { id: 'tl-5', requestId: 'req-demo-1', title: 'Donor accepted', description: 'Aarav N. (DEMO) responded: I am coming (ETA 18 min).', actorRole: 'donor', timestamp: isoOffsetMinutes(-19) },
    ],
  },
  {
    id: 'req-demo-2',
    patientLabel: 'Oncology Ward #19 (DEMO)',
    bloodGroup: 'A+',
    componentType: 'Platelets',
    unitsRequired: 2,
    unitsFulfilled: 0,
    hospitalName: 'Sunrise Multi-Specialty Hospital (DEMO)',
    city: 'Secunderabad',
    locationText: 'Station Road Campus, Secunderabad',
    reportedUrgency: 'Urgent',
    priorityLevel: 'High',
    priorityScore: 58,
    hospitalVerified: true,
    contactMasked: '+91-040****0202',
    status: 'Active',
    searchRadiusKm: 5,
    notificationsSent: 9,
    createdAt: isoOffsetMinutes(-95),
    isDemo: true,
    timeline: [
      { id: 'tl-21', requestId: 'req-demo-2', title: 'Emergency request created', description: '2 units of A+ Platelets needed today.', actorRole: 'patient', timestamp: isoOffsetMinutes(-95) },
      { id: 'tl-22', requestId: 'req-demo-2', title: 'Hospital verification completed', description: 'Ward transfusion request approved.', actorRole: 'admin', timestamp: isoOffsetMinutes(-88) },
    ],
  },
];

export const DEMO_DONOR_RESPONSES: LiveDonorResponse[] = [
  { id: 'resp-1', requestId: 'req-demo-1', donorId: 'd-1', donorName: 'Aarav N. (DEMO)', bloodGroup: 'O-', responseType: 'coming', distanceKm: 2.1, estimatedArrivalMinutes: 18, arrivalStatus: 'en_route', donationConfirmationStatus: 'pending', message: 'On my way via Ring Road.', respondedAt: isoOffsetMinutes(-19) },
  { id: 'resp-2', requestId: 'req-demo-1', donorId: 'd-2', donorName: 'Priya S. (DEMO)', bloodGroup: 'O-', responseType: 'contact_me', distanceKm: 4.6, estimatedArrivalMinutes: 30, arrivalStatus: 'pending', donationConfirmationStatus: 'pending', message: 'Can leave after quick call.', respondedAt: isoOffsetMinutes(-14) },
  { id: 'resp-3', requestId: 'req-demo-1', donorId: 'd-5', donorName: 'Vikram T. (DEMO)', bloodGroup: 'B-', responseType: 'not_available', distanceKm: 6.5, estimatedArrivalMinutes: null, arrivalStatus: 'cancelled', donationConfirmationStatus: 'pending', message: 'Out of station today.', respondedAt: isoOffsetMinutes(-11) },
];

export const DEMO_CAMPAIGNS: CampaignItem[] = [
  {
    id: 'camp-1',
    title: 'O-Negative Emergency Drive — City Center (DEMO)',
    description: 'Urgent weekend replenishment drive supporting trauma & ICU units.',
    bloodGroup: 'O-',
    componentType: 'Whole Blood',
    requiredUnits: 12,
    fulfilledUnits: 7,
    hospitalName: 'City Trauma & Cardiac Hospital (DEMO)',
    locationText: 'Emergency Wing B, Hyderabad',
    city: 'Hyderabad',
    urgency: 'Critical',
    startDate: isoOffsetDays(-1),
    endDate: isoOffsetDays(3),
    status: 'active',
    responseCount: 11,
    isDemo: true,
  },
  {
    id: 'camp-2',
    title: 'Platelet Heroes Campus Camp (DEMO)',
    description: 'Scheduled single-donor platelet drive supporting oncology wards.',
    bloodGroup: 'A+',
    componentType: 'Platelets',
    requiredUnits: 8,
    fulfilledUnits: 4,
    hospitalName: 'Sunrise Multi-Specialty Hospital (DEMO)',
    locationText: 'Station Road Campus, Secunderabad',
    city: 'Secunderabad',
    urgency: 'High',
    startDate: isoOffsetDays(0),
    endDate: isoOffsetDays(5),
    status: 'active',
    responseCount: 6,
    isDemo: true,
  },
];

export const DEMO_TRANSFERS: StockTransfer[] = [
  {
    id: 'tr-1',
    fromBankId: 'demo-bank-1',
    fromBankName: 'Metro Central Blood Bank (DEMO)',
    toBankId: 'demo-bank-2',
    toBankName: 'CareFirst Transfusion Center (DEMO)',
    bloodGroup: 'O+',
    componentType: 'PRBC',
    units: 5,
    status: 'approved',
    notes: 'Cold-chain courier authorized (4°C box).',
    createdAt: isoOffsetMinutes(-120),
  },
];

export const DEMO_AUDIT_LOGS: AuditLogEntry[] = [
  { id: 'log-1', actorName: 'System FEFO Engine', actorRole: 'system', action: 'EXPIRY_QUARANTINE', entityType: 'blood_inventory_batch', entityId: 'LL-EXP-009', timestamp: isoOffsetMinutes(-300), details: '4 expired A+ Platelet units removed from available stock.' },
  { id: 'log-2', actorName: 'Dr. Kavya (Admin DEMO)', actorRole: 'admin', action: 'HOSPITAL_VERIFIED', entityType: 'hospital', entityId: 'demo-hosp-1', timestamp: isoOffsetMinutes(-140), details: 'Verified emergency escalation credentials.' },
  { id: 'log-3', actorName: 'Metro Central (DEMO)', actorRole: 'blood_bank', action: 'STOCK_UPDATED', entityType: 'blood_inventory_batch', entityId: 'LL-O-NEG-104', timestamp: isoOffsetMinutes(-12), details: 'Updated O- Whole Blood batch count to 2 units.' },
];

export const DEMO_MONTHLY_TRENDS = [
  { month: 'Jul', donations: 142, requests: 118 },
  { month: 'Aug', donations: 168, requests: 132 },
  { month: 'Sep', donations: 155, requests: 140 },
  { month: 'Oct', donations: 194, requests: 151 },
  { month: 'Nov', donations: 210, requests: 169 },
  { month: 'Dec', donations: 238, requests: 182 },
];
