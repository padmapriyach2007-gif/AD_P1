import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Crosshair, Loader2, RefreshCw } from 'lucide-react';
import type {
  ActiveRouteBundle,
  BackendHealth,
  BloodFacility,
  BloodGroup,
  Coordinates,
  DonationRecord,
  DonorProfile,
  EmergencyRequest,
  LiveDeliveryItem,
  MapFilterCategory,
  NavTab,
  NotificationItem,
  PlaceSuggestion,
  PublicDonorMarker,
  RequestResponseItem,
  RequestStatus,
  ToastMessage,
  UserProfile,
} from './types/bloodlink';
import {
  computeRoutesApi,
  createEmergencyRequestApi,
  fetchBackendHealth,
  fetchEmergencyRequestsApi,
  fetchLiveDeliveriesApi,
  fetchNearbyDonorsApi,
  fetchNearbyFacilitiesApi,
  fetchPlaceDetailsApi,
  fetchRegisteredDonorCountApi,
  registerDonorApi,
  reverseGeocodeApi,
  textSearchPlacesApi,
  updateEmergencyStatusApi,
} from './services/api';
import { getSocket } from './services/socket';
import { useGeolocation } from './hooks/useGeolocation';
import { useLocalStorage } from './hooks/useLocalStorage';
import { TopNav } from './components/layout/TopNav';
import { BottomNav } from './components/layout/BottomNav';
import { BloodThemeBackdrop } from './components/layout/BloodThemeBackdrop';
import { BloodLinkMap } from './components/map/BloodLinkMap';
import { FloatingSearchBar } from './components/map/FloatingSearchBar';
import { FilterBar } from './components/map/FilterBar';
import { StatsCards } from './components/map/StatsCards';
import { NearbySidePanel } from './components/map/NearbySidePanel';
import { FacilityCard } from './components/map/FacilityCard';
import { FacilityDetailsModal } from './components/modals/FacilityDetailsModal';
import { EmergencyRequestModal } from './components/modals/EmergencyRequestModal';
import { BloodBankRegisterModal } from './components/modals/BloodBankRegisterModal';
import { BloodBanksView } from './components/views/BloodBanksView';
import { DonorDashboardView } from './components/views/DonorDashboardView';
import { EmergencyRequestsView } from './components/views/EmergencyRequestsView';
import { ProfileView } from './components/views/ProfileView';
import { ToastStack } from './components/ui/Toast';
import { BloodBeeChatbot } from './components/chatbot/BloodBeeChatbot';
import { AiBloodSearchBar } from './components/search/AiBloodSearchBar';
import type {
  AuditLogEntry,
  AuthUser,
  BankDirectoryRecord,
  BloodComponentType,
  CampaignItem,
  DonorResponseChoice,
  HospitalRecord,
  InventoryBatch,
  LiveDonorResponse,
  PlatformEmergencyRequest,
  PlatformView,
  SavedBloodRequestDraft,
  StockTransfer,
  SupportedLanguage,
  UserRole,
} from './types/platform';
import {
  DEMO_AUDIT_LOGS,
  DEMO_BANKS,
  DEMO_CAMPAIGNS,
  DEMO_DONOR_RESPONSES,
  DEMO_DONORS,
  DEMO_HOSPITALS,
  DEMO_INVENTORY_BATCHES,
  DEMO_REQUESTS,
  DEMO_TRANSFERS,
} from './services/demoData';
import { computePriority } from './services/lifelinkLogic';
import { LifeLinkBar } from './components/platform/LifeLinkBar';
import { AuthModal } from './components/platform/AuthModal';
import { InventoryCenterView } from './components/platform/InventoryCenterView';
import { DonorRadarView } from './components/platform/DonorRadarView';
import { CampaignsView } from './components/platform/CampaignsView';
import { RareBloodView } from './components/platform/RareBloodView';
import { RoleWorkspaceView } from './components/platform/RoleWorkspaceView';
import { BloodRequestDashboard } from './components/platform/BloodRequestDashboard';
import { BloodbeeHub } from './components/platform/BloodbeeHub';
import { BloodCompatibilityGuide } from './components/platform/BloodCompatibilityGuide';
import { ERaktKoshDashboard } from './components/platform/ERaktKoshDashboard';
import { DonorAvailabilityTab } from './components/platform/DonorAvailabilityTab';
import { createPatientRecord, type PatientRequestRecord } from './types/multiPatient';

const DEFAULT_USER_PROFILE: UserProfile = {
  fullName: 'Guest User',
  email: '',
  phone: '',
  bloodGroup: 'O+',
  defaultRadiusKm: 5,
  emergencyAlerts: true,
  donationReminders: true,
};

const DEFAULT_DONOR_PROFILE: DonorProfile = {
  donorId: null,
  isRegistered: false,
  fullName: '',
  bloodGroup: 'O+',
  phone: '',
  email: '',
  city: '',
  country: '',
  age: '',
  weightKg: '',
  availableForEmergency: true,
  consentNotifications: false,
  lastDonationDate: '',
  registeredAt: null,
};

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [platformView, setPlatformView] = useState<PlatformView>('blood_request');
  const [savedRequestDraft, setSavedRequestDraft] = useLocalStorage<SavedBloodRequestDraft>(
    'lifelink_saved_request_draft_v1',
    {
      bloodGroup: 'O+',
      unitsNeeded: 2,
      urgency: 'Critical',
      hospitalChoice: '(Enter hospital manually)',
      hospitalName: '',
      contactPhone: '',
      locationLabel: '',
      submitted: false,
      status: 'Pending',
      updatedAt: '',
    },
  );
  const [multiPatients, setMultiPatients] = useLocalStorage<PatientRequestRecord[]>(
    'bloodbee_patients_v1',
    [createPatientRecord(1)],
  );
  const [language, setLanguage] = useLocalStorage<SupportedLanguage>('lifelink_lang_v1', 'en');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [currentUser, setCurrentUser] = useLocalStorage<AuthUser>('lifelink_user_v1', {
    id: 'demo-admin',
    fullName: 'Dr. Kavya (DEMO)',
    email: 'admin@lifelink.demo',
    role: 'donor',
    preferredLanguage: 'en',
    isDemo: true,
  });
  const [batches, setBatches] = useLocalStorage<InventoryBatch[]>('lifelink_batches_v1', DEMO_INVENTORY_BATCHES);
  const [llRequests, setLlRequests] = useLocalStorage<PlatformEmergencyRequest[]>('lifelink_requests_v1', DEMO_REQUESTS);
  const [llResponses, setLlResponses] = useLocalStorage<LiveDonorResponse[]>('lifelink_responses_v1', DEMO_DONOR_RESPONSES);
  const [campaigns, setCampaigns] = useLocalStorage<CampaignItem[]>('lifelink_campaigns_v1', DEMO_CAMPAIGNS);
  const [hospitals, setHospitals] = useLocalStorage<HospitalRecord[]>('lifelink_hospitals_v1', DEMO_HOSPITALS);
  const [bankDirectory, setBankDirectory] = useLocalStorage<BankDirectoryRecord[]>('lifelink_banks_v1', DEMO_BANKS);
  const [transfers, setTransfers] = useLocalStorage<StockTransfer[]>('lifelink_transfers_v1', DEMO_TRANSFERS);
  const [auditLogs, setAuditLogs] = useLocalStorage<AuditLogEntry[]>('lifelink_audit_v1', DEMO_AUDIT_LOGS);

  const [userProfile, setUserProfile] = useLocalStorage<UserProfile>(
    'bloodlink_user_profile_v2',
    DEFAULT_USER_PROFILE,
  );
  const [donorProfile, setDonorProfile] = useLocalStorage<DonorProfile>(
    'bloodlink_donor_profile_v2',
    DEFAULT_DONOR_PROFILE,
  );
  const [donations, setDonations] = useLocalStorage<DonationRecord[]>(
    'bloodlink_donations_v2',
    [],
  );
  const [localRequests, setLocalRequests] = useLocalStorage<EmergencyRequest[]>(
    'bloodlink_requests_v2',
    [],
  );
  const [serverRequests, setServerRequests] = useState<EmergencyRequest[]>([]);
  const [notifications, setNotifications] = useLocalStorage<NotificationItem[]>(
    'bloodlink_notifications_v2',
    [],
  );

  // Global location state — NO hardcoded city!
  const [mapCenter, setMapCenter] = useState<Coordinates | null>(null);
  const [mapZoom, setMapZoom] = useState<number>(13);
  const [flyTrigger, setFlyTrigger] = useState<number>(0);
  const [currentCity, setCurrentCity] = useState<string | null>(null);
  const [currentCountry, setCurrentCountry] = useState<string | null>(null);
  const [locationLabel, setLocationLabel] = useState<string | null>(null);

  const [requestedRadiusKm, setRequestedRadiusKm] = useState<number>(userProfile.defaultRadiusKm || 5);
  const [effectiveRadiusKm, setEffectiveRadiusKm] = useState<number>(userProfile.defaultRadiusKm || 5);
  const [expandedFromKm, setExpandedFromKm] = useState<number | null>(null);
  const [usedRoutesApi, setUsedRoutesApi] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [sidePanelOpen, setSidePanelOpen] = useState(true);
  const [filterCategory, setFilterCategory] = useState<MapFilterCategory>('all_facilities');
  const [selectedBloodGroup, setSelectedBloodGroup] = useState<BloodGroup | null>(null);

  const [facilities, setFacilities] = useState<BloodFacility[]>([]);
  const [isFetchingFacilities, setIsFetchingFacilities] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedFacility, setSelectedFacility] = useState<BloodFacility | null>(null);

  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(null);
  const [donorNetworkCount, setDonorNetworkCount] = useState<number>(0);
  const [authorizedDonors, setAuthorizedDonors] = useState<PublicDonorMarker[]>([]);
  const [liveDeliveries, setLiveDeliveries] = useState<LiveDeliveryItem[]>([]);
  const [activeRoute, setActiveRoute] = useState<ActiveRouteBundle | null>(null);

  const [detailsFacility, setDetailsFacility] = useState<BloodFacility | null>(null);
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [requestPrefill, setRequestPrefill] = useState<BloodFacility | null>(null);
  const [isPickingRequestLocation, setIsPickingRequestLocation] = useState(false);
  const [pickedRequestCoords, setPickedRequestCoords] = useState<Coordinates | null>(null);
  const [lastMatchSummary, setLastMatchSummary] = useState<{
    donorCount: number;
    bloodBanks: Array<{ id: string; name: string; distanceKm: number; phone: string | null }>;
  } | null>(null);
  const [registerBankOpen, setRegisterBankOpen] = useState(false);
  const [registerBankPrefill, setRegisterBankPrefill] = useState<BloodFacility | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const geo = useGeolocation();

  const pushToast = useCallback(
    (title: string, description?: string, tone: ToastMessage['tone'] = 'info') => {
      const id = createId('toast');
      setToasts((prev) => [{ id, title, description, tone }, ...prev].slice(0, 4));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4600);
    },
    [],
  );

  const addNotification = useCallback(
    (item: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>) => {
      setNotifications((prev) =>
        [
          {
            ...item,
            id: createId('notif'),
            createdAt: new Date().toISOString(),
            read: false,
          },
          ...prev,
        ].slice(0, 30),
      );
    },
    [setNotifications],
  );

  // Merge server DB requests with any offline local requests
  const allRequests = useMemo(() => {
    return backendHealth?.database.connected ? serverRequests : localRequests;
  }, [backendHealth?.database.connected, localRequests, serverRequests]);

  // Initial backend health + live data check
  useEffect(() => {
    fetchBackendHealth()
      .then((health) => {
        setBackendHealth(health);
        if (health.database.connected) {
          fetchEmergencyRequestsApi()
            .then(setServerRequests)
            .catch(() => {});
          fetchRegisteredDonorCountApi()
            .then(setDonorNetworkCount)
            .catch(() => {});
          fetchLiveDeliveriesApi()
            .then(setLiveDeliveries)
            .catch(() => {});
        }
      })
      .catch(() => {
        setBackendHealth(null);
      });
  }, []);

  const loadNearby = useCallback(
    async (center: Coordinates, radKm: number, bloodGroup: BloodGroup | null) => {
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsFetchingFacilities(true);
      setFetchError(null);

      try {
        const res = await fetchNearbyFacilitiesApi({
          lat: center.lat,
          lng: center.lng,
          radiusKm: radKm,
          autoExpand: radKm <= 10,
          bloodGroup,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        setFacilities(res.facilities);
        setEffectiveRadiusKm(res.effectiveRadiusKm);
        setExpandedFromKm(res.expanded ? res.requestedRadiusKm : null);
        setUsedRoutesApi(res.usedRoutesApi);
      } catch (err) {
        if (controller.signal.aborted) return;
        setFetchError(
          err instanceof Error
            ? err.message
            : 'Unable to fetch nearby blood banks from backend Google Places proxy.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsFetchingFacilities(false);
        }
      }
    },
    [],
  );

  // Socket.IO real-time updates
  useEffect(() => {
    const socket = getSocket();

    const onCreated = (req: EmergencyRequest) => {
      const normalized: EmergencyRequest = { ...req, source: 'server', responses: req.responses ?? [] };
      setServerRequests((prev) => {
        if (prev.some((item) => item.id === normalized.id)) return prev;
        return [normalized, ...prev];
      });
      if (userProfile.emergencyAlerts) {
        addNotification({
          title: `${req.urgency} ${req.bloodGroup} Request`,
          message: `${req.unitsNeeded} unit(s) needed at ${req.hospitalName}.`,
          kind: 'emergency',
          targetTab: 'emergency',
        });
      }
    };

    const onUpdated = (payload: { id: string; status: RequestStatus }) => {
      setServerRequests((prev) =>
        prev.map((r) => (r.id === payload.id ? { ...r, status: payload.status } : r)),
      );
    };

    const onResponse = (resp: RequestResponseItem) => {
      setServerRequests((prev) =>
        prev.map((r) =>
          r.id === resp.requestId
            ? { ...r, responses: [resp, ...(r.responses ?? [])] }
            : r,
        ),
      );
      addNotification({
        title: `Blood Bank Response Received`,
        message: `${resp.responderName} responded (${resp.status}).`,
        kind: 'emergency',
        targetTab: 'emergency',
      });
    };

    const onInventoryUpdated = (payload: { bloodBankName: string }) => {
      addNotification({
        title: 'Verified Inventory Updated',
        message: `${payload.bloodBankName} published updated live stock.`,
        kind: 'inventory',
        targetTab: 'home',
      });
      if (mapCenter) {
        void loadNearby(mapCenter, requestedRadiusKm, selectedBloodGroup);
      }
    };

    const onDonorAlert = (payload: { bloodGroup: string; hospitalName: string; distanceKm: number }) => {
      pushToast(
        `Urgent ${payload.bloodGroup} donor match`,
        `${payload.hospitalName} (~${payload.distanceKm.toFixed(1)} km away)`,
        'warning',
      );
      addNotification({
        title: `Compatible ${payload.bloodGroup} Match Nearby`,
        message: `${payload.hospitalName} (~${payload.distanceKm.toFixed(1)} km away).`,
        kind: 'donor',
        targetTab: 'emergency',
      });
    };

    const onTrackingUpdated = (dlv: LiveDeliveryItem) => {
      setLiveDeliveries((prev) => {
        const exists = prev.some((item) => item.id === dlv.id);
        return exists
          ? prev.map((item) => (item.id === dlv.id ? dlv : item))
          : [dlv, ...prev];
      });
    };

    socket.on('emergency:created', onCreated);
    socket.on('emergency:updated', onUpdated);
    socket.on('emergency:response', onResponse);
    socket.on('inventory:updated', onInventoryUpdated);
    socket.on('donor:notification', onDonorAlert);
    socket.on('tracking:started', onTrackingUpdated);
    socket.on('tracking:updated', onTrackingUpdated);

    if (donorProfile.donorId) {
      socket.emit('join:donor', donorProfile.donorId);
    }

    return () => {
      socket.off('emergency:created', onCreated);
      socket.off('emergency:updated', onUpdated);
      socket.off('emergency:response', onResponse);
      socket.off('inventory:updated', onInventoryUpdated);
      socket.off('donor:notification', onDonorAlert);
      socket.off('tracking:started', onTrackingUpdated);
      socket.off('tracking:updated', onTrackingUpdated);
    };
  }, [addNotification, donorProfile.donorId, loadNearby, mapCenter, pushToast, requestedRadiusKm, selectedBloodGroup, userProfile.emergencyAlerts]);

  const resolveCityCountry = useCallback(async (coords: Coordinates) => {
    try {
      const geoInfo = await reverseGeocodeApi(coords);
      setCurrentCity(geoInfo.city);
      setCurrentCountry(geoInfo.country);
      const label = [geoInfo.city, geoInfo.country].filter(Boolean).join(', ');
      if (label) setLocationLabel(label);
    } catch {
      setLocationLabel(`${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)}`);
    }
  }, []);

  // Trigger discovery whenever real center / radius / bloodGroup changes
  useEffect(() => {
    if (!mapCenter) return;
    void loadNearby(mapCenter, requestedRadiusKm, selectedBloodGroup);
    if (backendHealth?.database.connected) {
      fetchNearbyDonorsApi(mapCenter, requestedRadiusKm, selectedBloodGroup)
        .then(setAuthorizedDonors)
        .catch(() => setAuthorizedDonors([]));
    }
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [backendHealth?.database.connected, loadNearby, mapCenter, requestedRadiusKm, selectedBloodGroup]);

  const handleShowFastestRoute = useCallback(
    async (facility: BloodFacility) => {
      const origin = geo.coords ?? mapCenter;
      if (!origin) {
        pushToast('Origin needed', 'Enable GPS or search a starting location first.', 'warning');
        return;
      }
      try {
        const res = await computeRoutesApi(origin, facility.coords, true);
        setActiveRoute({
          originLabel: geo.coords ? 'Your location' : locationLabel || 'Selected point',
          destinationLabel: facility.name,
          origin: res.origin,
          destination: res.destination,
          routes: res.routes,
          fastestIndex: res.fastestIndex,
          shortestIndex: res.shortestIndex,
          selectedIndex: res.fastestIndex,
        });
        pushToast(
          'Traffic-aware route ready',
          `${res.routes[res.fastestIndex]?.durationText} to ${facility.name}`,
          'success',
        );
      } catch (err) {
        pushToast(
          'Google Routes API unavailable',
          err instanceof Error ? err.message : 'Opening Google Maps Directions instead.',
          'warning',
        );
      }
    },
    [geo.coords, locationLabel, mapCenter, pushToast],
  );

  const handleUseCurrentLocation = useCallback(
    (silent = false) => {
      geo.requestLocation(
        (coords) => {
          setMapCenter(coords);
          setMapZoom(13);
          setFlyTrigger((n) => n + 1);
          setSelectedFacility(null);
          void resolveCityCountry(coords);
          if (!silent) {
            pushToast('GPS location detected', 'Searching nearby hospitals & blood banks.', 'success');
          }
        },
        (message) => {
          if (!silent) {
            pushToast('Location access needed', message, 'warning');
          }
        },
      );
    },
    [geo, pushToast, resolveCityCountry],
  );

  // Auto-request browser geolocation once on load (NO hardcoded city fallback)
  const didAutoLocate = useRef(false);
  useEffect(() => {
    if (didAutoLocate.current) return;
    didAutoLocate.current = true;
    handleUseCurrentLocation(true);
  }, [handleUseCurrentLocation]);

  const handleSelectSuggestion = async (suggestion: PlaceSuggestion) => {
    try {
      const place = await fetchPlaceDetailsApi(suggestion.placeId, geo.coords ?? mapCenter);
      setMapCenter(place.coords);
      setMapZoom(13);
      setFlyTrigger((n) => n + 1);
      setSelectedFacility(place.types.includes('locality') || place.types.includes('country') ? null : place);
      const label = [place.city, place.country].filter(Boolean).join(', ') || suggestion.mainText;
      setLocationLabel(label);
      setCurrentCity(place.city);
      setCurrentCountry(place.country);
    } catch (err) {
      pushToast('Place lookup failed', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const handleSearchTextSubmit = async (query: string) => {
    try {
      const matches = await textSearchPlacesApi(query, geo.coords ?? mapCenter);
      if (matches.length === 0) {
        pushToast('No results found', `Could not locate "${query}" via Google Places.`, 'warning');
        return;
      }
      const top = matches[0];
      setMapCenter(top.coords);
      setMapZoom(13);
      setFlyTrigger((n) => n + 1);
      setSelectedFacility(top);
      setLocationLabel([top.city, top.country].filter(Boolean).join(', ') || top.name);
      void resolveCityCountry(top.coords);
    } catch (err) {
      pushToast('Search error', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const handleSearchThisArea = (center: Coordinates) => {
    setMapCenter(center);
    setSelectedFacility(null);
    void resolveCityCountry(center);
  };

  const handlePickManualLocation = (coords: Coordinates) => {
    if (isPickingRequestLocation) {
      setPickedRequestCoords(coords);
      setIsPickingRequestLocation(false);
      setRequestModalOpen(true);
      pushToast('Emergency location pinned', `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`, 'success');
      return;
    }
    setMapCenter(coords);
    setSelectedFacility(null);
    void resolveCityCountry(coords);
    pushToast('Search center moved', 'Discovering blood banks around pinned coordinates.', 'info');
  };

  const handleShowOnMap = (facility: BloodFacility) => {
    setActiveTab('home');
    setSelectedFacility(facility);
    setMapCenter(facility.coords);
    setMapZoom(15);
    setFlyTrigger((n) => n + 1);
  };

  const handleExpandRadius = () => {
    const steps = [5, 10, 25, 50, 100];
    const next = steps.find((s) => s > effectiveRadiusKm) ?? 100;
    setRequestedRadiusKm(next);
  };

  // Counts & filtered list
  const bloodBankCount = useMemo(() => facilities.filter((f) => f.kind !== 'hospital').length, [facilities]);
  const hospitalCount = useMemo(() => facilities.filter((f) => f.kind === 'hospital').length, [facilities]);
  const nearbyCount = useMemo(() => facilities.filter((f) => f.distanceKm <= 5).length, [facilities]);
  const verifiedCount = useMemo(() => facilities.filter((f) => f.inventoryState === 'verified').length, [facilities]);
  const activeRequestsCount = useMemo(
    () => allRequests.filter((r) => r.status === 'Active').length,
    [allRequests],
  );
  const verifiedBloodGroupCount = useMemo(() => {
    const groups = new Set<BloodGroup>();
    for (const f of facilities) {
      for (const inv of f.inventory) {
        if (inv.status === 'verified' && inv.unitsAvailable > 0) groups.add(inv.bloodGroup);
      }
    }
    return groups.size;
  }, [facilities]);

  const filteredFacilities = useMemo(() => {
    return facilities.filter((item) => {
      if (filterCategory === 'all_blood_banks') return item.kind !== 'hospital';
      if (filterCategory === 'hospitals') return item.kind === 'hospital';
      if (filterCategory === 'nearby') return item.distanceKm <= 5;
      if (filterCategory === 'verified_only') return item.inventoryState === 'verified';
      return true;
    });
  }, [facilities, filterCategory]);

  const handleOpenRequestModal = (facility?: BloodFacility | null) => {
    setRequestPrefill(facility ?? selectedFacility ?? null);
    setRequestModalOpen(true);
  };

  const handleSubmitRequest = async (payload: {
    patientName: string;
    bloodGroup: BloodGroup;
    unitsNeeded: number;
    urgency: 'Critical' | 'Urgent' | 'Scheduled';
    hospitalName: string;
    hospitalPlaceId?: string | null;
    locationText: string;
    coords: Coordinates | null;
    contactPhone: string;
    notes: string;
  }) => {
    if (backendHealth?.database.connected && payload.coords) {
      const res = await createEmergencyRequestApi({
        ...payload,
        city: currentCity,
        country: currentCountry,
        lat: payload.coords.lat,
        lng: payload.coords.lng,
        matchRadiusKm: Math.max(25, effectiveRadiusKm),
      });
      setLastMatchSummary({
        donorCount: res.matchedDonorCount,
        bloodBanks: res.matchedBloodBanks,
      });
      setActiveTab('emergency');
      pushToast(
        'Emergency dispatched globally',
        `Notified ${res.matchedDonorCount} eligible donor(s) & ${res.matchedBloodBanks.length} registered bank(s).`,
        'success',
      );
      return;
    }

    const localReq: EmergencyRequest = {
      id: createId('req'),
      patientName: payload.patientName,
      bloodGroup: payload.bloodGroup,
      unitsNeeded: payload.unitsNeeded,
      urgency: payload.urgency,
      hospitalName: payload.hospitalName,
      hospitalPlaceId: payload.hospitalPlaceId,
      locationText: payload.locationText,
      city: currentCity,
      country: currentCountry,
      coords: payload.coords ?? undefined,
      contactPhone: payload.contactPhone,
      notes: payload.notes,
      status: 'Active',
      createdAt: new Date().toISOString(),
      source: 'local',
    };
    setLocalRequests((prev) => [localReq, ...prev]);
    addNotification({
      title: `${payload.urgency} ${payload.bloodGroup} Request Saved (Local)`,
      message: `${payload.unitsNeeded} unit(s) at ${payload.hospitalName}. Connect PostgreSQL for live donor dispatch.`,
      kind: 'emergency',
      targetTab: 'emergency',
    });
    pushToast(
      'Saved locally (DB offline)',
      'Configure PostgreSQL in server/.env to notify nearby donors & blood banks in real time.',
      'warning',
    );
  };

  const handleUpdateRequestStatus = async (id: string, status: RequestStatus) => {
    if (backendHealth?.database.connected) {
      try {
        await updateEmergencyStatusApi(id, status);
      } catch (err) {
        pushToast('Update failed', err instanceof Error ? err.message : undefined, 'error');
        return;
      }
    } else {
      setLocalRequests((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    }
    pushToast(`Request marked ${status}`, undefined, status === 'Fulfilled' ? 'success' : 'info');
  };

  const handleSaveDonor = async (profile: DonorProfile) => {
    let donorId = profile.donorId;
    if (backendHealth?.database.connected) {
      const res = await registerDonorApi(profile, geo.coords ?? mapCenter);
      donorId = res.donor.id;
      getSocket().emit('join:donor', donorId);
      fetchRegisteredDonorCountApi()
        .then(setDonorNetworkCount)
        .catch(() => {});
      pushToast('Donor registered in PostgreSQL', 'Subscribed to real-time compatible alerts.', 'success');
    } else {
      pushToast('Donor saved locally', 'Connect PostgreSQL to join the live donor network.', 'warning');
    }
    setDonorProfile({ ...profile, donorId });
    setUserProfile((prev) => ({
      ...prev,
      fullName: profile.fullName || prev.fullName,
      bloodGroup: profile.bloodGroup,
      phone: profile.phone || prev.phone,
    }));
  };

  const handleClearLocalData = () => {
    setLocalRequests([]);
    setDonations([]);
    setDonorProfile(DEFAULT_DONOR_PROFILE);
    setUserProfile(DEFAULT_USER_PROFILE);
    setNotifications([]);
    pushToast('Local preferences cleared', undefined, 'info');
  };

  const registeredDonorsDisplay = backendHealth?.database.connected
    ? donorNetworkCount
    : donorProfile.isRegistered
      ? 1
      : 0;

  const isDemoMode = !backendHealth?.database.connected;

  const appendAudit = useCallback(
    (action: string, entityType: string, entityId: string, details: string) => {
      setAuditLogs((prev) =>
        [
          {
            id: createId('log'),
            actorName: currentUser.fullName,
            actorRole: currentUser.role,
            action,
            entityType,
            entityId,
            timestamp: new Date().toISOString(),
            details,
          },
          ...prev,
        ].slice(0, 80),
      );
    },
    [currentUser.fullName, currentUser.role, setAuditLogs],
  );

  const handleSelectNavTab = (tab: NavTab) => {
    setActiveTab(tab);
    setPlatformView(tab);
  };

  const handleSelectPlatformView = (view: PlatformView) => {
    setPlatformView(view);
    if (view === 'home' || view === 'blood_banks' || view === 'donor' || view === 'emergency' || view === 'profile') {
      setActiveTab(view);
    }
  };

  const handleDonorRespond = (requestId: string, choice: DonorResponseChoice, etaMinutes?: number) => {
    const respId = createId('resp');
    setLlResponses((prev) => {
      const filtered = prev.filter((r) => !(r.requestId === requestId && r.donorId === currentUser.id));
      return [
        {
          id: respId,
          requestId,
          donorId: currentUser.id,
          donorName: currentUser.fullName,
          bloodGroup: donorProfile.bloodGroup,
          responseType: choice,
          distanceKm: 2.8,
          estimatedArrivalMinutes: etaMinutes ?? null,
          arrivalStatus: choice === 'coming' ? 'en_route' : choice === 'not_available' ? 'cancelled' : 'pending',
          donationConfirmationStatus: 'pending',
          message: choice === 'coming' ? 'On my way.' : choice === 'contact_me' ? 'Please reach out.' : '',
          respondedAt: new Date().toISOString(),
        },
        ...filtered,
      ];
    });
    setLlRequests((prev) =>
      prev.map((r) =>
        r.id === requestId
          ? {
              ...r,
              status: choice === 'coming' && r.status === 'Active' ? 'Matched' : r.status,
              timeline: [
                ...r.timeline,
                {
                  id: createId('tl'),
                  requestId,
                  title: `Donor responded: ${choice.replace('_', ' ')}`,
                  description: `${currentUser.fullName} (${donorProfile.bloodGroup})${etaMinutes ? ` — ETA ~${etaMinutes} min` : ''}.`,
                  actorRole: 'donor',
                  timestamp: new Date().toISOString(),
                },
              ],
            }
          : r,
      ),
    );
    appendAudit('DONOR_RESPONSE', 'emergency_request', requestId, `${currentUser.fullName} responded ${choice}.`);
    pushToast('Response recorded live', `Marked as "${choice.replace('_', ' ')}"`, 'success');
  };

  const handleCreateLlRequest = (payload: {
    patientLabel: string;
    bloodGroup: BloodGroup;
    componentType: BloodComponentType;
    unitsRequired: number;
    hospitalName: string;
    urgency: 'Critical' | 'Urgent' | 'Scheduled';
  }) => {
    const id = createId('llreq');
    const nowIso = new Date().toISOString();
    const usableStock = batches
      .filter((b) => b.bloodGroup === payload.bloodGroup && new Date(b.expiryDate).getTime() > Date.now())
      .reduce((sum, b) => sum + b.unitsAvailable, 0);
    const prio = computePriority({
      hospitalVerified: true,
      urgency: payload.urgency,
      bloodGroup: payload.bloodGroup,
      unitsRequired: payload.unitsRequired,
      availableStockUnits: usableStock,
      acceptedDonors: 0,
    });
    const newReq: PlatformEmergencyRequest = {
      id,
      patientLabel: payload.patientLabel,
      bloodGroup: payload.bloodGroup,
      componentType: payload.componentType,
      unitsRequired: payload.unitsRequired,
      unitsFulfilled: 0,
      hospitalName: payload.hospitalName,
      city: currentCity || 'Hyderabad',
      locationText: payload.hospitalName,
      reportedUrgency: payload.urgency,
      priorityLevel: prio.level,
      priorityScore: prio.score,
      hospitalVerified: false,
      contactMasked: '+91-000****0000',
      status: 'Active',
      searchRadiusKm: 10,
      notificationsSent: 6,
      createdAt: nowIso,
      isDemo: isDemoMode,
      timeline: [
        { id: createId('tl'), requestId: id, title: 'Emergency request created', description: `${payload.unitsRequired}u ${payload.bloodGroup} ${payload.componentType} requested.`, actorRole: currentUser.role, timestamp: nowIso },
        { id: createId('tl'), requestId: id, title: 'Nearby blood banks & donors notified', description: 'Smart radar dispatched initial alerts within 10 km.', actorRole: 'system', timestamp: nowIso },
      ],
    };
    setLlRequests((prev) => [newReq, ...prev]);
    appendAudit('EMERGENCY_CREATED', 'emergency_request', id, `${payload.unitsRequired}u ${payload.bloodGroup} at ${payload.hospitalName}`);
    pushToast('Emergency request dispatched', `Priority: ${prio.level} (${prio.score})`, 'success');
  };

  return (
    <div className="app-shell">
      <BloodThemeBackdrop />
      <TopNav
        activeTab={activeTab}
        onSelectTab={handleSelectNavTab}
        notifications={notifications}
        onMarkAllRead={() => setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))}
        onMarkRead={(id) =>
          setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
        }
        activeRequestsCount={activeRequestsCount}
        isFetchingMap={isFetchingFacilities}
        facilityCount={facilities.length}
        userProfile={userProfile}
      />

      <LifeLinkBar
        activeView={platformView}
        onSelectView={handleSelectPlatformView}
        language={language}
        onLanguageChange={setLanguage}
        currentUser={currentUser}
        isDemoMode={isDemoMode}
        onOpenAuth={() => setAuthModalOpen(true)}
      />

      <main className="app-main">
        {platformView !== 'blood_request' && savedRequestDraft.submitted && (
          <div className="ll-saved-req-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="ll-blood-pill">{savedRequestDraft.bloodGroup}</span>
              <span>
                <strong>{savedRequestDraft.unitsNeeded} unit(s)</strong> ·{' '}
                <strong>{savedRequestDraft.urgency}</strong> · {savedRequestDraft.hospitalName} ·{' '}
                {savedRequestDraft.contactPhone}
              </span>
              <span className="ll-status-pill ll-st-sufficient">{savedRequestDraft.status}</span>
            </div>
            <button
              type="button"
              className="ll-btn ll-btn-outline"
              onClick={() => setPlatformView('blood_request')}
            >
              ← Back to Blood Request
            </button>
          </div>
        )}

        {platformView === 'blood_request' && (
          <BloodRequestDashboard
            patients={multiPatients}
            onPatientsChange={setMultiPatients}
            facilities={facilities}
            batches={batches}
            donors={authorizedDonors}
            userCoords={geo.coords ?? mapCenter}
            gpsLabel={locationLabel}
            isDemo={isDemoMode}
            onNotify={pushToast}
            onSaveAndMatch={(next, navigateToMain) => {
              setSavedRequestDraft(next);
              setSelectedBloodGroup(next.bloodGroup);
              handleCreateLlRequest({
                patientLabel: `Emergency ${next.bloodGroup} Case`,
                bloodGroup: next.bloodGroup,
                componentType: 'Whole Blood',
                unitsRequired: next.unitsNeeded,
                hospitalName: next.hospitalName,
                urgency: next.urgency === 'Normal' ? 'Scheduled' : next.urgency,
              });
              if (navigateToMain) {
                setActiveTab('home');
                setPlatformView('home');
              }
            }}
            onRegisterQuickDonor={(d) => {
              setDonorProfile((prev) => ({
                ...prev,
                isRegistered: true,
                fullName: d.fullName,
                bloodGroup: d.bloodGroup,
                phone: d.phone,
                availableForEmergency: d.available,
                consentNotifications: true,
              }));
              appendAudit('QUICK_DONOR_REGISTERED', 'donor', d.fullName, `${d.bloodGroup} (${d.preferredContactMethod})`);
              pushToast('Quick donor saved', `${d.fullName} (${d.bloodGroup})`, 'success');
            }}
          />
        )}

        {platformView === 'donor_availability' && (
          <DonorAvailabilityTab
            backendConnected={Boolean(backendHealth?.database.connected)}
            onNotify={pushToast}
          />
        )}

        {platformView === 'availability_dashboard' && (
          <ERaktKoshDashboard
            backendConnected={Boolean(backendHealth?.database.connected)}
            currentUser={currentUser}
            onNotify={pushToast}
          />
        )}

        {platformView === 'bloodbee_hub' && (
          <BloodbeeHub
            backendConnected={Boolean(backendHealth?.database.connected)}
            onNotify={pushToast}
          />
        )}

        {platformView === 'compat_guide' && <BloodCompatibilityGuide />}

        {platformView === 'inventory' && (
          <InventoryCenterView
            batches={batches}
            language={language}
            isDemo={isDemoMode}
            onRequestTransfer={(payload) => {
              const id = createId('tr');
              setTransfers((prev) => [
                {
                  id,
                  fromBankId: payload.fromBankId,
                  fromBankName: payload.fromBankName,
                  toBankId: payload.toBankId,
                  toBankName: payload.toBankName,
                  bloodGroup: payload.bloodGroup,
                  componentType: payload.componentType,
                  units: payload.units,
                  status: 'requested',
                  notes: 'FEFO redistribution proposed from Inventory Monitor.',
                  createdAt: new Date().toISOString(),
                },
                ...prev,
              ]);
              appendAudit('TRANSFER_REQUESTED', 'stock_transfer', id, `${payload.units}u ${payload.bloodGroup} ${payload.fromBankName} -> ${payload.toBankName}`);
              pushToast('Stock transfer proposed', `${payload.units}u ${payload.bloodGroup} queued for authorization.`, 'info');
            }}
          />
        )}

        {platformView === 'radar' && (
          <DonorRadarView
            donors={DEMO_DONORS}
            isDemo={isDemoMode}
            onDispatchAlert={({ bloodGroup, radiusKm, count }) => {
              appendAudit('RADAR_ALERT_SENT', 'donor_radar', bloodGroup, `Notified ${count} donor(s) within ${radiusKm} km.`);
              pushToast('Donor Radar alerts sent', `${count} eligible ${bloodGroup} donor(s) notified.`, 'success');
            }}
          />
        )}

        {platformView === 'campaigns' && (
          <CampaignsView
            campaigns={campaigns}
            canCreate={true}
            isDemo={isDemoMode}
            onCreateCampaign={(camp) => {
              const id = createId('camp');
              setCampaigns((prev) => [{ ...camp, id, fulfilledUnits: 0, responseCount: 0, status: 'active' }, ...prev]);
              appendAudit('CAMPAIGN_CREATED', 'campaign', id, camp.title);
              pushToast('Campaign launched', camp.title, 'success');
            }}
            onPledgeCampaign={(campaignId) => {
              setCampaigns((prev) =>
                prev.map((c) => {
                  if (c.id !== campaignId || c.status !== 'active') return c;
                  const nextFulfilled = Math.min(c.requiredUnits, c.fulfilledUnits + 1);
                  const closed = nextFulfilled >= c.requiredUnits;
                  return {
                    ...c,
                    fulfilledUnits: nextFulfilled,
                    responseCount: c.responseCount + 1,
                    status: closed ? 'fulfilled' : 'active',
                  };
                }),
              );
              appendAudit('CAMPAIGN_PLEDGE', 'campaign', campaignId, '1 unit pledged toward emergency drive.');
              pushToast('Pledge recorded', 'Campaign progress updated immediately.', 'success');
            }}
            onCopyShareLink={(title) => {
              void navigator.clipboard?.writeText(`${window.location.origin}?campaign=${encodeURIComponent(title)}`);
              pushToast('Share link copied', title, 'info');
            }}
          />
        )}

        {platformView === 'rare_blood' && (
          <RareBloodView
            donors={DEMO_DONORS}
            isDemo={isDemoMode}
            onRequestCoordination={(donor) => {
              appendAudit('RARE_COORDINATION_REQUESTED', 'donor', donor.id, `${donor.bloodGroup} coordination requested.`);
              pushToast('Coordination request logged', 'Authorized blood bank will verify phenotype & consent.', 'info');
            }}
          />
        )}

        {platformView === 'role_dashboard' && (
          <RoleWorkspaceView
            currentUser={currentUser}
            language={language}
            batches={batches}
            requests={llRequests}
            responses={llResponses}
            hospitals={hospitals}
            banks={bankDirectory}
            transfers={transfers}
            auditLogs={auditLogs}
            donorLastDonation={donorProfile.lastDonationDate}
            donorBloodGroup={donorProfile.bloodGroup}
            donorAvailable={donorProfile.availableForEmergency}
            onSwitchRole={(role: UserRole) => setCurrentUser((prev) => ({ ...prev, role }))}
            onToggleDonorAvailable={(next) => setDonorProfile((prev) => ({ ...prev, availableForEmergency: next }))}
            onDonorBloodGroupChange={(bg) => setDonorProfile((prev) => ({ ...prev, bloodGroup: bg }))}
            onLogDonation={(date) => {
              setDonorProfile((prev) => ({ ...prev, lastDonationDate: date }));
              appendAudit('DONATION_RECORDED', 'donor', currentUser.id, `Last donation set to ${date}.`);
              pushToast('Donation recorded', '90-day potential eligibility recalculated.', 'success');
            }}
            onDonorRespond={handleDonorRespond}
            onCreateRequest={handleCreateLlRequest}
            onFulfillRequest={(reqId) => {
              setLlRequests((prev) =>
                prev.map((r) =>
                  r.id === reqId
                    ? {
                        ...r,
                        status: 'Fulfilled',
                        unitsFulfilled: r.unitsRequired,
                        timeline: [
                          ...r.timeline,
                          {
                            id: createId('tl'),
                            requestId: reqId,
                            title: 'Request fulfilled & closed',
                            description: `Closed by ${currentUser.fullName}.`,
                            actorRole: currentUser.role,
                            timestamp: new Date().toISOString(),
                          },
                        ],
                      }
                    : r,
                ),
              );
              appendAudit('REQUEST_FULFILLED', 'emergency_request', reqId, 'Marked fulfilled and closed.');
              pushToast('Request fulfilled', 'Closed and logged in audit trail.', 'success');
            }}
            onAddBatch={(batch) => {
              const id = createId('batch');
              setBatches((prev) => [{ ...batch, id, status: 'available', lastUpdated: new Date().toISOString() }, ...prev]);
              appendAudit('BATCH_ADDED', 'blood_inventory_batch', batch.batchCode, `${batch.unitsAvailable}u ${batch.bloodGroup} ${batch.componentType}`);
              pushToast('Batch added', `${batch.batchCode} (${batch.unitsAvailable}u ${batch.bloodGroup})`, 'success');
            }}
            onAdjustBatchUnits={(batchId, delta) => {
              setBatches((prev) =>
                prev.map((b) =>
                  b.id === batchId
                    ? { ...b, unitsAvailable: Math.max(0, b.unitsAvailable + delta), lastUpdated: new Date().toISOString() }
                    : b,
                ),
              );
            }}
            onRemoveBatch={(batchId) => {
              setBatches((prev) => prev.filter((b) => b.id !== batchId));
              appendAudit('BATCH_REMOVED', 'blood_inventory_batch', batchId, 'Removed from active inventory.');
              pushToast('Batch removed', undefined, 'info');
            }}
            onToggleVerifyHospital={(hospitalId) => {
              setHospitals((prev) => prev.map((h) => (h.id === hospitalId ? { ...h, verified: !h.verified } : h)));
              appendAudit('HOSPITAL_VERIFICATION_CHANGED', 'hospital', hospitalId, 'Verification status toggled by admin.');
            }}
            onToggleVerifyBank={(bankId) => {
              setBankDirectory((prev) => prev.map((b) => (b.id === bankId ? { ...b, verified: !b.verified } : b)));
              appendAudit('BANK_VERIFICATION_CHANGED', 'blood_bank', bankId, 'Verification status toggled by admin.');
            }}
            onApproveTransfer={(transferId) => {
              setTransfers((prev) => prev.map((t) => (t.id === transferId ? { ...t, status: 'completed' } : t)));
              appendAudit('TRANSFER_COMPLETED', 'stock_transfer', transferId, 'Cold-chain transfer confirmed.');
              pushToast('Transfer confirmed', 'Traceability recorded in audit log.', 'success');
            }}
          />
        )}

        {['home', 'blood_banks', 'donor', 'emergency', 'profile'].includes(platformView) && activeTab === 'home' && (
          <div className="map-dashboard">
            <NearbySidePanel
              open={sidePanelOpen}
              onToggleOpen={() => setSidePanelOpen((prev) => !prev)}
              facilities={filteredFacilities}
              selectedFacilityId={selectedFacility?.id ?? null}
              selectedBloodGroup={selectedBloodGroup}
              effectiveRadiusKm={effectiveRadiusKm}
              expandedFromKm={expandedFromKm}
              usedRoutesApi={usedRoutesApi}
              locationLabel={locationLabel}
              isLoading={isFetchingFacilities}
              userLocation={geo.coords}
              onSelectFacility={handleShowOnMap}
              onExpandRadius={handleExpandRadius}
              onOpenRegisterBank={(fac) => {
                setRegisterBankPrefill(fac ?? null);
                setRegisterBankOpen(true);
              }}
            />

            <div className="map-canvas-area">
              <BloodLinkMap
                center={mapCenter}
                zoom={mapZoom}
                userLocation={geo.coords}
                facilities={filteredFacilities}
                emergencyRequests={allRequests}
                donors={authorizedDonors}
                deliveries={liveDeliveries}
                activeRoute={activeRoute}
                onSelectRouteIndex={(idx) =>
                  setActiveRoute((prev) => (prev ? { ...prev, selectedIndex: idx } : null))
                }
                onClearRoute={() => setActiveRoute(null)}
                selectedFacilityId={selectedFacility?.id ?? null}
                onSelectFacility={setSelectedFacility}
                onClearSelection={() => setSelectedFacility(null)}
                onSearchThisArea={handleSearchThisArea}
                onPickManualLocation={handlePickManualLocation}
                flyTrigger={flyTrigger}
                hasSelectedFacility={Boolean(selectedFacility)}
                isPickingRequestLocation={isPickingRequestLocation}
              />

              {isPickingRequestLocation && (
                <div className="map-loading-pill" role="status">
                  Click anywhere on Google Maps to pin the emergency request location
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ height: 26, marginLeft: 6 }}
                    onClick={() => {
                      setIsPickingRequestLocation(false);
                      setRequestModalOpen(true);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              )}

              <div className="map-top-overlay">
                <FloatingSearchBar
                  query={searchQuery}
                  onQueryChange={setSearchQuery}
                  locationBias={geo.coords ?? mapCenter}
                  currentLocationLabel={locationLabel}
                  facilities={facilities}
                  onSelectFacility={handleShowOnMap}
                  onSelectSuggestion={(s) => void handleSelectSuggestion(s)}
                  onSearchTextSubmit={(q) => void handleSearchTextSubmit(q)}
                  onUseCurrentLocation={() => handleUseCurrentLocation(false)}
                  isLocating={geo.status === 'requesting'}
                  filtersOpen={filtersOpen}
                  onToggleFilters={() => setFiltersOpen((prev) => !prev)}
                  onRequestBlood={() => handleOpenRequestModal(selectedFacility)}
                />

                <AiBloodSearchBar
                  currentCoords={geo.coords ?? mapCenter}
                  onApplySearchLocation={(coords, label, bg, radKm) => {
                    setMapCenter(coords);
                    setMapZoom(13);
                    setLocationLabel(label);
                    if (bg) setSelectedBloodGroup(bg);
                    setRequestedRadiusKm(radKm);
                  }}
                />

                <FilterBar
                  visible={filtersOpen}
                  category={filterCategory}
                  onCategoryChange={setFilterCategory}
                  selectedBloodGroup={selectedBloodGroup}
                  onBloodGroupChange={setSelectedBloodGroup}
                  radiusKm={requestedRadiusKm}
                  onRadiusChange={setRequestedRadiusKm}
                  bloodBankCount={bloodBankCount}
                  hospitalCount={hospitalCount}
                  nearbyCount={nearbyCount}
                  verifiedCount={verifiedCount}
                />

                <StatsCards
                  bloodBankCount={bloodBankCount}
                  hospitalCount={hospitalCount}
                  activeRequestsCount={activeRequestsCount}
                  verifiedBloodGroupCount={verifiedBloodGroupCount}
                  registeredDonorsCount={registeredDonorsDisplay}
                  onNavigate={setActiveTab}
                  onRequestBlood={() => handleOpenRequestModal(null)}
                />
              </div>

              {/* Permission denied / waiting banner (NO hardcoded city fallback!) */}
              {!mapCenter && (geo.status === 'denied' || geo.status === 'unavailable' || geo.status === 'error') && (
                <div className="map-error-banner" role="alert">
                  <Crosshair size={17} color="#d92332" style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <strong>Location access unavailable</strong>
                    <div style={{ fontSize: '0.73rem', color: 'var(--color-slate)' }}>
                      {geo.errorMessage || 'Search any city or country above to explore blood banks worldwide.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleUseCurrentLocation(false)}
                  >
                    Retry GPS
                  </button>
                </div>
              )}

              {isFetchingFacilities && (
                <div className="map-loading-pill" role="status">
                  <Loader2 size={15} className="spin" />
                  Searching Google Places near {locationLabel || 'location'}…
                </div>
              )}

              {!isFetchingFacilities && fetchError && (
                <div className="map-error-banner" role="alert">
                  <AlertTriangle size={17} color="#d92332" style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>Discovery service unavailable</strong>
                    <div style={{ fontSize: '0.72rem', color: 'var(--color-slate)' }}>{fetchError}</div>
                  </div>
                  {mapCenter && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void loadNearby(mapCenter, requestedRadiusKm, selectedBloodGroup)}
                    >
                      <RefreshCw size={13} /> Retry
                    </button>
                  )}
                </div>
              )}

              {selectedFacility && (
                <FacilityCard
                  facility={selectedFacility}
                  userLocation={geo.coords}
                  onClose={() => setSelectedFacility(null)}
                  onViewDetails={setDetailsFacility}
                  onRequestHere={(fac) => handleOpenRequestModal(fac)}
                  onShowFastestRoute={(fac) => void handleShowFastestRoute(fac)}
                />
              )}
            </div>
          </div>
        )}

        {['home', 'blood_banks', 'donor', 'emergency', 'profile'].includes(platformView) && activeTab === 'blood_banks' && (
          <BloodBanksView
            facilities={facilities}
            userLocation={geo.coords}
            searchLabel={locationLabel || 'your area'}
            isLoading={isFetchingFacilities}
            onRefresh={() => {
              if (mapCenter) void loadNearby(mapCenter, requestedRadiusKm, selectedBloodGroup);
            }}
            onShowOnMap={handleShowOnMap}
            onViewDetails={setDetailsFacility}
            onOpenRegisterBank={(fac) => {
              setRegisterBankPrefill(fac ?? null);
              setRegisterBankOpen(true);
            }}
          />
        )}

        {['home', 'blood_banks', 'donor', 'emergency', 'profile'].includes(platformView) && activeTab === 'donor' && (
          <DonorDashboardView
            donorProfile={donorProfile}
            onSaveDonor={handleSaveDonor}
            donations={donations}
            onAddDonation={(record) => {
              setDonations((prev) => [{ ...record, id: createId('don') }, ...prev]);
              setDonorProfile((prev) => ({ ...prev, lastDonationDate: record.date }));
              pushToast('Donation logged', 'Eligibility cooldown updated.', 'success');
            }}
            onDeleteDonation={(id) => setDonations((prev) => prev.filter((d) => d.id !== id))}
            facilities={facilities}
            userLocation={geo.coords}
            requests={allRequests}
            onShowOnMap={handleShowOnMap}
          />
        )}

        {['home', 'blood_banks', 'donor', 'emergency', 'profile'].includes(platformView) && activeTab === 'emergency' && (
          <EmergencyRequestsView
            requests={allRequests}
            matchSummary={lastMatchSummary}
            onDismissMatchSummary={() => setLastMatchSummary(null)}
            onOpenNewRequest={() => handleOpenRequestModal(null)}
            onUpdateStatus={(id, status) => void handleUpdateRequestStatus(id, status)}
            onResponseSaved={(msg) => pushToast('Response sent', msg, 'success')}
          />
        )}

        {['home', 'blood_banks', 'donor', 'emergency', 'profile'].includes(platformView) && activeTab === 'profile' && (
          <ProfileView
            profile={userProfile}
            onSaveProfile={(next) => {
              setUserProfile(next);
              setRequestedRadiusKm(next.defaultRadiusKm);
              pushToast('Preferences saved', undefined, 'success');
            }}
            geoStatus={geo.status}
            backendHealth={backendHealth}
            onRequestLocation={() => handleUseCurrentLocation(false)}
            onClearLocalData={handleClearLocalData}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={handleSelectNavTab}
        activeRequestsCount={activeRequestsCount}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        language={language}
        backendConnected={Boolean(backendHealth?.database.connected)}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          setLanguage(user.preferredLanguage);
          setPlatformView('role_dashboard');
          pushToast(`Signed in as ${user.role.replace('_', ' ')}`, user.fullName, 'success');
        }}
      />

      <FacilityDetailsModal
        facility={detailsFacility}
        userLocation={geo.coords}
        onClose={() => setDetailsFacility(null)}
        onRequestHere={(fac) => handleOpenRequestModal(fac)}
        onRegisterBank={(fac) => {
          setRegisterBankPrefill(fac);
          setRegisterBankOpen(true);
        }}
        onCopySuccess={(msg) => pushToast(msg, undefined, 'success')}
      />

      <EmergencyRequestModal
        open={requestModalOpen}
        prefillFacility={requestPrefill}
        currentCoords={geo.coords ?? mapCenter}
        pickedCoords={pickedRequestCoords}
        currentLocationLabel={locationLabel}
        nearbyFacilities={facilities}
        defaultBloodGroup={userProfile.bloodGroup}
        defaultPhone={userProfile.phone}
        onClose={() => {
          setRequestModalOpen(false);
          setPickedRequestCoords(null);
        }}
        onRequestMapPick={() => {
          setRequestModalOpen(false);
          setActiveTab('home');
          setIsPickingRequestLocation(true);
          pushToast('Map pick mode active', 'Click anywhere on Google Maps to set request location.', 'info');
        }}
        onSubmit={handleSubmitRequest}
      />

      <BloodBankRegisterModal
        open={registerBankOpen}
        prefillFacility={registerBankPrefill}
        defaultCoords={geo.coords ?? mapCenter}
        onClose={() => setRegisterBankOpen(false)}
        onRegistered={(msg) => {
          pushToast('Verified portal updated', msg, 'success');
          if (mapCenter) void loadNearby(mapCenter, requestedRadiusKm, selectedBloodGroup);
        }}
      />

      <BloodBeeChatbot
        activeTab={activeTab}
        locationLabel={locationLabel ?? ''}
        selectedBloodGroup={selectedBloodGroup}
        facilities={facilities}
        activeRequestsCount={activeRequestsCount}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
