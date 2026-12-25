import type {
  BackendHealth,
  BloodFacility,
  BloodGroup,
  Coordinates,
  DonorProfile,
  EmergencyRequest,
  InventoryRecord,
  PlaceSuggestion,
  RegisteredBloodBank,
  RequestStatus,
  ReverseGeocodeInfo,
} from '../types/bloodlink';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000'
).replace(/\/$/, '');

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed with status ${response.status}`;
    const err = new Error(message) as Error & { status?: number; code?: string };
    err.status = response.status;
    err.code = data?.code;
    throw err;
  }

  return data as T;
}

export async function fetchBackendHealth(): Promise<BackendHealth> {
  return requestJson<BackendHealth>('/api/health');
}

export interface NearbyFacilitiesResponse {
  origin: Coordinates;
  requestedRadiusKm: number;
  effectiveRadiusKm: number;
  expanded: boolean;
  usedRoutesApi: boolean;
  cached: boolean;
  bloodGroupFilter: BloodGroup | null;
  facilities: BloodFacility[];
  fetchedAt: string;
}

export async function fetchNearbyFacilitiesApi(params: {
  lat: number;
  lng: number;
  radiusKm: number;
  autoExpand?: boolean;
  bloodGroup?: BloodGroup | null;
  signal?: AbortSignal;
}): Promise<NearbyFacilitiesResponse> {
  const qs = new URLSearchParams({
    lat: String(params.lat),
    lng: String(params.lng),
    radiusKm: String(params.radiusKm),
    autoExpand: params.autoExpand === false ? 'false' : 'true',
  });
  if (params.bloodGroup) qs.set('bloodGroup', params.bloodGroup);

  return requestJson<NearbyFacilitiesResponse>(`/api/facilities/nearby?${qs.toString()}`, {
    signal: params.signal,
  });
}

export async function autocompletePlacesApi(
  query: string,
  bias?: Coordinates | null,
  signal?: AbortSignal,
): Promise<PlaceSuggestion[]> {
  const qs = new URLSearchParams({ q: query });
  if (bias) {
    qs.set('lat', String(bias.lat));
    qs.set('lng', String(bias.lng));
  }
  const res = await requestJson<{ suggestions: PlaceSuggestion[] }>(
    `/api/places/autocomplete?${qs.toString()}`,
    { signal },
  );
  return res.suggestions ?? [];
}

export async function fetchPlaceDetailsApi(
  placeId: string,
  origin?: Coordinates | null,
): Promise<BloodFacility> {
  const qs = new URLSearchParams();
  if (origin) {
    qs.set('lat', String(origin.lat));
    qs.set('lng', String(origin.lng));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await requestJson<{ place: BloodFacility }>(
    `/api/places/details/${encodeURIComponent(placeId)}${suffix}`,
  );
  return res.place;
}

export async function textSearchPlacesApi(
  query: string,
  bias?: Coordinates | null,
): Promise<BloodFacility[]> {
  const qs = new URLSearchParams({ q: query });
  if (bias) {
    qs.set('lat', String(bias.lat));
    qs.set('lng', String(bias.lng));
  }
  const res = await requestJson<{ places: BloodFacility[] }>(
    `/api/places/search?${qs.toString()}`,
  );
  return res.places ?? [];
}

export async function reverseGeocodeApi(
  coords: Coordinates,
  signal?: AbortSignal,
): Promise<ReverseGeocodeInfo> {
  const qs = new URLSearchParams({
    lat: String(coords.lat),
    lng: String(coords.lng),
  });
  return requestJson<ReverseGeocodeInfo>(`/api/places/reverse-geocode?${qs.toString()}`, {
    signal,
  });
}

export async function fetchEmergencyRequestsApi(): Promise<EmergencyRequest[]> {
  const res = await requestJson<{ requests: EmergencyRequest[] }>('/api/emergency-requests');
  return (res.requests ?? []).map((r) => ({ ...r, source: 'server' }));
}

export async function createEmergencyRequestApi(payload: {
  patientName: string;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  urgency: 'Critical' | 'Urgent' | 'Scheduled';
  hospitalName: string;
  hospitalPlaceId?: string | null;
  locationText: string;
  city?: string | null;
  country?: string | null;
  lat: number;
  lng: number;
  contactPhone: string;
  notes: string;
  matchRadiusKm?: number;
}): Promise<{
  request: EmergencyRequest;
  matchedDonorCount: number;
  matchedBloodBanks: Array<{ id: string; name: string; distanceKm: number; phone: string | null }>;
}> {
  return requestJson('/api/emergency-requests', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateEmergencyStatusApi(
  id: string,
  status: RequestStatus,
): Promise<void> {
  await requestJson(`/api/emergency-requests/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function respondToEmergencyApi(
  requestId: string,
  payload: {
    responderType: 'blood_bank' | 'donor';
    bloodBankId?: string;
    donorId?: string;
    responderName: string;
    status: 'offered' | 'accepted' | 'declined';
    unitsOffered?: number;
    contactPhone?: string;
    message: string;
  },
  bloodBankApiKey?: string,
) {
  return requestJson(`/api/emergency-requests/${encodeURIComponent(requestId)}/respond`, {
    method: 'POST',
    headers: bloodBankApiKey ? { 'x-blood-bank-key': bloodBankApiKey } : undefined,
    body: JSON.stringify(payload),
  });
}

export async function registerDonorApi(profile: DonorProfile, coords: Coordinates | null) {
  return requestJson<{ donor: { id: string } }>('/api/donors/register', {
    method: 'POST',
    body: JSON.stringify({
      fullName: profile.fullName,
      bloodGroup: profile.bloodGroup,
      phone: profile.phone,
      email: profile.email || undefined,
      city: profile.city || undefined,
      country: profile.country || undefined,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      age: profile.age === '' ? null : profile.age,
      weightKg: profile.weightKg === '' ? null : profile.weightKg,
      lastDonationDate: profile.lastDonationDate || null,
      availableForEmergency: profile.availableForEmergency,
      consentNotifications: profile.consentNotifications,
    }),
  });
}

export async function fetchRegisteredDonorCountApi(): Promise<number> {
  const res = await requestJson<{ count: number }>('/api/donors/count');
  return res.count;
}

export async function registerBloodBankApi(payload: {
  googlePlaceId?: string | null;
  name: string;
  address: string;
  city?: string | null;
  country?: string | null;
  lat: number;
  lng: number;
  phone?: string | null;
  email?: string | null;
}) {
  return requestJson<{ bloodBank: RegisteredBloodBank; apiKey: string; warning: string }>(
    '/api/blood-banks/register',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function updateBloodBankInventoryApi(
  bankId: string,
  apiKey: string,
  items: Array<{ bloodGroup: BloodGroup; unitsAvailable: number; status: 'verified' | 'unavailable' }>,
) {
  return requestJson<{ bloodBankId: string; inventory: InventoryRecord[] }>(
    `/api/blood-banks/${encodeURIComponent(bankId)}/inventory`,
    {
      method: 'PUT',
      headers: { 'x-blood-bank-key': apiKey },
      body: JSON.stringify({ items }),
    },
  );
}

export async function computeRoutesApi(
  origin: Coordinates,
  destination: Coordinates,
  alternatives = true,
) {
  return requestJson<{
    origin: Coordinates;
    destination: Coordinates;
    routes: import('../types/bloodlink').RouteOption[];
    fastestIndex: number;
    shortestIndex: number;
  }>('/api/routes/compute', {
    method: 'POST',
    body: JSON.stringify({ origin, destination, alternatives }),
  });
}

export async function recommendBloodBankApi(payload: {
  hospitalCoords: Coordinates;
  bloodGroup: BloodGroup;
  unitsNeeded: number;
  maxRadiusKm?: number;
}) {
  return requestJson<{
    recommended: {
      id: string;
      name: string;
      address: string;
      phone: string | null;
      coords: Coordinates;
      compatibleUnits: number;
      distanceKm: number;
      durationSeconds: number | null;
      durationText: string | null;
      trafficCondition: import('../types/bloodlink').TrafficCondition;
      routes: import('../types/bloodlink').RouteOption[];
      fastestIndex: number;
      shortestIndex: number;
    } | null;
    message?: string;
  }>('/api/routes/recommend', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchNearbyDonorsApi(
  coords: Coordinates,
  radiusKm: number,
  bloodGroup?: BloodGroup | null,
) {
  const qs = new URLSearchParams({
    lat: String(coords.lat),
    lng: String(coords.lng),
    radiusKm: String(radiusKm),
  });
  if (bloodGroup) qs.set('bloodGroup', bloodGroup);
  const res = await requestJson<{ donors: import('../types/bloodlink').PublicDonorMarker[] }>(
    `/api/donors/nearby?${qs.toString()}`,
  );
  return res.donors ?? [];
}

export async function fetchLiveDeliveriesApi() {
  const res = await requestJson<{ deliveries: import('../types/bloodlink').LiveDeliveryItem[] }>(
    '/api/tracking',
  );
  return res.deliveries ?? [];
}

export interface AssistantChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantClientContextPayload {
  activeTab?: string;
  locationLabel?: string;
  selectedBloodGroup?: string;
  activeRequestsCount?: number;
  nearbyFacilities?: Array<{
    name: string;
    kind?: string;
    address?: string;
    inventoryState?: string;
    compatibleUnitsAvailable?: number;
    distanceKm?: number;
    isDemo?: boolean;
  }>;
}

export interface AssistantChatResponse {
  reply: string;
  provider: 'gemini' | 'openai' | 'bloodbee-grounded';
  liveDatabaseConnected: boolean;
  timestamp: string;
}

export async function sendAssistantChatApi(payload: {
  message: string;
  history?: AssistantChatMessageInput[];
  clientContext?: AssistantClientContextPayload;
}): Promise<AssistantChatResponse> {
  return requestJson<AssistantChatResponse>('/api/assistant/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface NlSearchFacilityMatch {
  id: string;
  name: string;
  kind: 'blood_bank' | 'hospital';
  address: string;
  phone: string | null;
  lat: number;
  lng: number;
  distanceKm: number;
  verificationStatus:
    | 'live_verified'
    | 'recently_synchronized'
    | 'manually_reported'
    | 'unverified_or_unavailable';
  verificationLabel: string;
  matchedBloodGroup: BloodGroup | null;
  matchedComponent: string | null;
  availableUnits: number | null;
  meetsRequiredUnits: boolean | null;
  lastUpdated: string | null;
  sourceAttribution: string;
}

export interface NlBloodSearchResponse {
  extracted: {
    rawQuery: string;
    bloodGroup: BloodGroup | null;
    component: string | null;
    unitsNeeded: number | null;
    radiusKm: number;
    useCurrentLocation: boolean;
    hospitalOrLocation: string | null;
  };
  needsClarification: boolean;
  clarificationMessage: string | null;
  resolvedLocation: {
    label: string;
    lat: number;
    lng: number;
    source: 'geocoded' | 'device_gps';
  } | null;
  facilities: NlSearchFacilityMatch[];
  timestamp: string;
}

export async function nlBloodSearchApi(payload: {
  query: string;
  lat?: number;
  lng?: number;
}): Promise<NlBloodSearchResponse> {
  return requestJson<NlBloodSearchResponse>('/api/assistant/nl-search', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
