import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import type {
  BloodFacility,
  BloodGroup,
  Coordinates,
  DonationRecord,
  DonorProfile,
  EmergencyRequest,
  MapFilterCategory,
  NavTab,
  NotificationItem,
  PlaceSuggestion,
  RequestStatus,
  ToastMessage,
  UserProfile,
} from './types/bloodlink';
import { fetchNearbyFacilities } from './services/osm';
import { haversineDistanceKm } from './services/geo';
import { useGeolocation } from './hooks/useGeolocation';
import { useLocalStorage } from './hooks/useLocalStorage';
import { TopNav } from './components/layout/TopNav';
import { BottomNav } from './components/layout/BottomNav';
import { BloodLinkMap } from './components/map/BloodLinkMap';
import { FloatingSearchBar } from './components/map/FloatingSearchBar';
import { FilterBar } from './components/map/FilterBar';
import { StatsCards } from './components/map/StatsCards';
import { FacilityCard } from './components/map/FacilityCard';
import { FacilityDetailsModal } from './components/modals/FacilityDetailsModal';
import { EmergencyRequestModal } from './components/modals/EmergencyRequestModal';
import { BloodBanksView } from './components/views/BloodBanksView';
import { DonorDashboardView } from './components/views/DonorDashboardView';
import { EmergencyRequestsView } from './components/views/EmergencyRequestsView';
import { ProfileView } from './components/views/ProfileView';
import { ToastStack } from './components/ui/Toast';

const DEFAULT_CENTER: Coordinates = { lat: 12.9716, lng: 77.5946 };

const DEFAULT_USER_PROFILE: UserProfile = {
  fullName: 'Guest User',
  email: '',
  phone: '',
  bloodGroup: 'O+',
  defaultRadiusKm: 10,
  emergencyAlerts: true,
  donationReminders: true,
};

const DEFAULT_DONOR_PROFILE: DonorProfile = {
  isRegistered: false,
  fullName: '',
  bloodGroup: 'O+',
  phone: '',
  city: '',
  age: '',
  weightKg: '',
  availableForEmergency: true,
  lastDonationDate: '',
  registeredAt: null,
};

const INITIAL_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'welcome-osm',
    title: 'Live OpenStreetMap Mode Active',
    message:
      'Allow location access to discover real blood banks and hospitals around you. Stock levels are marked unverified until a live API is linked.',
    createdAt: new Date().toISOString(),
    read: false,
    kind: 'info',
    targetTab: 'home',
  },
];

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');

  // Persisted user data (no fake blood banks, no fake stock, no fake requests)
  const [userProfile, setUserProfile] = useLocalStorage<UserProfile>(
    'bloodlink_user_profile_v1',
    DEFAULT_USER_PROFILE,
  );
  const [donorProfile, setDonorProfile] = useLocalStorage<DonorProfile>(
    'bloodlink_donor_profile_v1',
    DEFAULT_DONOR_PROFILE,
  );
  const [donations, setDonations] = useLocalStorage<DonationRecord[]>(
    'bloodlink_donations_v1',
    [],
  );
  const [requests, setRequests] = useLocalStorage<EmergencyRequest[]>(
    'bloodlink_requests_v1',
    [],
  );
  const [notifications, setNotifications] = useLocalStorage<NotificationItem[]>(
    'bloodlink_notifications_v1',
    INITIAL_NOTIFICATIONS,
  );

  // Map & real OpenStreetMap state
  const [mapCenter, setMapCenter] = useState<Coordinates>(DEFAULT_CENTER);
  const [mapZoom, setMapZoom] = useState<number>(13);
  const [flyTrigger, setFlyTrigger] = useState<number>(0);
  const [searchLabel, setSearchLabel] = useState<string>('Bengaluru (default view)');
  const [radiusKm, setRadiusKm] = useState<number>(userProfile.defaultRadiusKm || 10);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filtersOpen, setFiltersOpen] = useState<boolean>(true);
  const [filterCategory, setFilterCategory] = useState<MapFilterCategory>('all_facilities');
  const [selectedBloodGroup, setSelectedBloodGroup] = useState<BloodGroup | null>(null);

  const [facilities, setFacilities] = useState<BloodFacility[]>([]);
  const [isFetchingFacilities, setIsFetchingFacilities] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedFacility, setSelectedFacility] = useState<BloodFacility | null>(null);

  // Modals & Toasts
  const [detailsFacility, setDetailsFacility] = useState<BloodFacility | null>(null);
  const [requestModalOpen, setRequestModalOpen] = useState<boolean>(false);
  const [requestPrefill, setRequestPrefill] = useState<BloodFacility | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const geo = useGeolocation();

  const pushToast = useCallback(
    (title: string, description?: string, tone: ToastMessage['tone'] = 'info') => {
      const id = createId('toast');
      setToasts((prev) => [{ id, title, description, tone }, ...prev].slice(0, 4));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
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
        ].slice(0, 25),
      );
    },
    [setNotifications],
  );

  const loadFacilities = useCallback(
    async (center: Coordinates, radKm: number) => {
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsFetchingFacilities(true);
      setFetchError(null);

      try {
        const result = await fetchNearbyFacilities(center, radKm, controller.signal);
        if (controller.signal.aborted) return;
        setFacilities(result.facilities);
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not load nearby blood banks from OpenStreetMap.';
        setFetchError(msg);
      } finally {
        if (!controller.signal.aborted) {
          setIsFetchingFacilities(false);
        }
      }
    },
    [],
  );

  // Trigger live facility lookup whenever center or radius changes
  useEffect(() => {
    void loadFacilities(mapCenter, radiusKm);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [loadFacilities, mapCenter, radiusKm]);

  // Recalculate distances if user grants live GPS location
  const facilitiesWithDistance = useMemo(() => {
    const ref = geo.coords ?? mapCenter;
    return facilities
      .map((item) => ({
        ...item,
        distanceKm: haversineDistanceKm(ref, item.coords),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [facilities, geo.coords, mapCenter]);

  const handleUseCurrentLocation = useCallback(
    (silent = false) => {
      geo.requestLocation(
        (coords) => {
          setMapCenter(coords);
          setMapZoom(13);
          setSearchLabel('your current location');
          setFlyTrigger((n) => n + 1);
          setSelectedFacility(null);
          if (!silent) {
            pushToast('Location updated', 'Loading real blood banks & hospitals near you.', 'success');
          }
        },
        (message) => {
          if (!silent) {
            pushToast('Location unavailable', message, 'warning');
          }
        },
      );
    },
    [geo, pushToast],
  );

  // Automatically ask for user location once on startup
  const didAutoLocate = useRef(false);
  useEffect(() => {
    if (didAutoLocate.current) return;
    didAutoLocate.current = true;
    handleUseCurrentLocation(true);
  }, [handleUseCurrentLocation]);

  // Derived counts
  const bloodBankCount = useMemo(
    () => facilitiesWithDistance.filter((f) => f.kind !== 'hospital').length,
    [facilitiesWithDistance],
  );
  const hospitalCount = useMemo(
    () => facilitiesWithDistance.filter((f) => f.kind === 'hospital').length,
    [facilitiesWithDistance],
  );
  const nearbyCount = useMemo(
    () => facilitiesWithDistance.filter((f) => f.distanceKm <= 5).length,
    [facilitiesWithDistance],
  );
  const activeRequestsCount = useMemo(
    () => requests.filter((r) => r.status === 'Active').length,
    [requests],
  );
  const verifiedBloodGroupCount = useMemo(() => {
    const groups = new Set<BloodGroup>();
    for (const f of facilitiesWithDistance) {
      if (f.verifiedInventory) {
        (Object.keys(f.verifiedInventory) as BloodGroup[]).forEach((g) => {
          if ((f.verifiedInventory?.[g] ?? 0) > 0) groups.add(g);
        });
      }
    }
    return groups.size;
  }, [facilitiesWithDistance]);

  const filteredMapFacilities = useMemo(() => {
    return facilitiesWithDistance.filter((item) => {
      if (selectedBloodGroup && item.kind === 'hospital') return false;
      if (filterCategory === 'all_blood_banks') return item.kind !== 'hospital';
      if (filterCategory === 'hospitals') return item.kind === 'hospital';
      if (filterCategory === 'nearby') return item.distanceKm <= 5;
      return true;
    });
  }, [facilitiesWithDistance, filterCategory, selectedBloodGroup]);

  const handleSelectPlace = (place: PlaceSuggestion) => {
    setMapCenter(place.coords);
    setMapZoom(13);
    setFlyTrigger((n) => n + 1);
    setSearchLabel(place.shortTitle);
    setSelectedFacility(null);
    pushToast(`Moved map to ${place.shortTitle}`, 'Fetching real nearby blood banks…', 'info');
  };

  const handlePickMapCenter = (coords: Coordinates) => {
    setMapCenter(coords);
    setSearchLabel(`${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)}`);
    setSelectedFacility(null);
    pushToast('Search area updated', 'Loading blood banks near selected point.', 'info');
  };

  const handleShowOnMap = (facility: BloodFacility) => {
    setActiveTab('home');
    setSelectedFacility(facility);
    setMapCenter(facility.coords);
    setMapZoom(15);
    setFlyTrigger((n) => n + 1);
  };

  const handleOpenRequestModal = (facility?: BloodFacility | null) => {
    setRequestPrefill(facility ?? selectedFacility ?? null);
    setRequestModalOpen(true);
  };

  const handleSubmitRequest = (
    payload: Omit<EmergencyRequest, 'id' | 'status' | 'createdAt'>,
  ) => {
    const newRequest: EmergencyRequest = {
      ...payload,
      id: createId('req'),
      status: 'Active',
      createdAt: new Date().toISOString(),
    };
    setRequests((prev) => [newRequest, ...prev]);

    if (userProfile.emergencyAlerts) {
      addNotification({
        title: `${payload.urgency} ${payload.bloodGroup} Request Saved`,
        message: `${payload.unitsNeeded} unit(s) for ${payload.hospitalName}. Saved locally in Emergency Requests.`,
        kind: 'emergency',
        targetTab: 'emergency',
      });
    }

    pushToast(
      'Emergency request created',
      `${payload.bloodGroup} (${payload.unitsNeeded} unit${payload.unitsNeeded > 1 ? 's' : ''}) at ${payload.hospitalName}.`,
      'success',
    );
  };

  const handleUpdateRequestStatus = (id: string, status: RequestStatus) => {
    setRequests((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    pushToast(`Request marked ${status}`, undefined, status === 'Fulfilled' ? 'success' : 'info');
  };

  const handleSaveDonor = (profile: DonorProfile) => {
    setDonorProfile(profile);
    setUserProfile((prev) => ({
      ...prev,
      fullName: profile.fullName || prev.fullName,
      bloodGroup: profile.bloodGroup,
      phone: profile.phone || prev.phone,
    }));
    addNotification({
      title: 'Donor Profile Active',
      message: `Registered locally as a ${profile.bloodGroup} donor.`,
      kind: 'donor',
      targetTab: 'donor',
    });
    pushToast('Donor profile saved', `Blood group ${profile.bloodGroup} updated locally.`, 'success');
  };

  const handleAddDonation = (record: Omit<DonationRecord, 'id'>) => {
    setDonations((prev) => [{ ...record, id: createId('don') }, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
    setDonorProfile((prev) => ({
      ...prev,
      lastDonationDate:
        !prev.lastDonationDate || record.date > prev.lastDonationDate
          ? record.date
          : prev.lastDonationDate,
    }));
    pushToast('Donation logged', 'Eligibility cooldown timer updated.', 'success');
  };

  const handleDeleteDonation = (id: string) => {
    setDonations((prev) => prev.filter((d) => d.id !== id));
    pushToast('Donation record removed', undefined, 'info');
  };

  const handleSaveUserProfile = (profile: UserProfile) => {
    setUserProfile(profile);
    setRadiusKm(profile.defaultRadiusKm);
    pushToast('Preferences saved', undefined, 'success');
  };

  const handleClearLocalData = () => {
    setRequests([]);
    setDonations([]);
    setDonorProfile(DEFAULT_DONOR_PROFILE);
    setUserProfile(DEFAULT_USER_PROFILE);
    setNotifications(INITIAL_NOTIFICATIONS);
    pushToast('Local data cleared', 'All browser-saved profiles and requests were reset.', 'warning');
  };

  return (
    <div className="app-shell">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        notifications={notifications}
        onMarkAllRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
        onMarkRead={(id) =>
          setNotifications((prev) =>
            prev.map((n) => (n.id === id ? { ...n, read: true } : n)),
          )
        }
        activeRequestsCount={activeRequestsCount}
        isFetchingMap={isFetchingFacilities}
        facilityCount={facilitiesWithDistance.length}
        userProfile={userProfile}
      />

      <main className="app-main">
        {activeTab === 'home' && (
          <div className="map-dashboard">
            <BloodLinkMap
              center={mapCenter}
              zoom={mapZoom}
              userLocation={geo.coords}
              facilities={filteredMapFacilities}
              selectedFacilityId={selectedFacility?.id ?? null}
              onSelectFacility={setSelectedFacility}
              onClearSelection={() => setSelectedFacility(null)}
              onPickMapCenter={handlePickMapCenter}
              flyTrigger={flyTrigger}
            />

            <div className="map-top-overlay">
              <FloatingSearchBar
                query={searchQuery}
                onQueryChange={setSearchQuery}
                facilities={facilitiesWithDistance}
                onSelectFacility={handleShowOnMap}
                onSelectPlace={handleSelectPlace}
                onUseCurrentLocation={() => handleUseCurrentLocation(false)}
                isLocating={geo.status === 'requesting'}
                filtersOpen={filtersOpen}
                onToggleFilters={() => setFiltersOpen((prev) => !prev)}
                onRequestBlood={() => handleOpenRequestModal(selectedFacility)}
              />

              <FilterBar
                visible={filtersOpen}
                category={filterCategory}
                onCategoryChange={setFilterCategory}
                selectedBloodGroup={selectedBloodGroup}
                onBloodGroupChange={setSelectedBloodGroup}
                radiusKm={radiusKm}
                onRadiusChange={setRadiusKm}
                bloodBankCount={bloodBankCount}
                hospitalCount={hospitalCount}
                nearbyCount={nearbyCount}
              />

              {/* Compact stats strip renders inside top overlay on mobile via CSS */}
              <StatsCards
                bloodBankCount={bloodBankCount}
                hospitalCount={hospitalCount}
                activeRequestsCount={activeRequestsCount}
                verifiedBloodGroupCount={verifiedBloodGroupCount}
                registeredDonorsCount={donorProfile.isRegistered ? 1 : 0}
                onNavigate={setActiveTab}
                onRequestBlood={() => handleOpenRequestModal(null)}
              />
            </div>

            {isFetchingFacilities && (
              <div className="map-loading-pill" role="status">
                <Loader2 size={15} className="spin" />
                Loading real blood banks near {searchLabel}…
              </div>
            )}

            {!isFetchingFacilities && fetchError && (
              <div className="map-error-banner" role="alert">
                <AlertTriangle size={17} color="#d92332" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong>Map data temporarily unreachable</strong>
                  <div style={{ fontSize: '0.72rem', color: 'var(--color-slate)' }}>
                    {fetchError}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void loadFacilities(mapCenter, radiusKm)}
                >
                  <RefreshCw size={13} />
                  Retry
                </button>
              </div>
            )}

            {selectedFacility && (
              <FacilityCard
                facility={selectedFacility}
                userLocation={geo.coords}
                onClose={() => setSelectedFacility(null)}
                onViewDetails={setDetailsFacility}
                onRequestHere={(fac) => handleOpenRequestModal(fac)}
              />
            )}
          </div>
        )}

        {activeTab === 'blood_banks' && (
          <BloodBanksView
            facilities={facilitiesWithDistance}
            userLocation={geo.coords}
            searchLabel={searchLabel}
            isLoading={isFetchingFacilities}
            onRefresh={() => void loadFacilities(mapCenter, radiusKm)}
            onShowOnMap={handleShowOnMap}
            onViewDetails={setDetailsFacility}
          />
        )}

        {activeTab === 'donor' && (
          <DonorDashboardView
            donorProfile={donorProfile}
            onSaveDonor={handleSaveDonor}
            donations={donations}
            onAddDonation={handleAddDonation}
            onDeleteDonation={handleDeleteDonation}
            facilities={facilitiesWithDistance}
            userLocation={geo.coords}
            requests={requests}
            onShowOnMap={handleShowOnMap}
          />
        )}

        {activeTab === 'emergency' && (
          <EmergencyRequestsView
            requests={requests}
            onOpenNewRequest={() => handleOpenRequestModal(null)}
            onUpdateStatus={handleUpdateRequestStatus}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileView
            profile={userProfile}
            onSaveProfile={handleSaveUserProfile}
            geoStatus={geo.status}
            onRequestLocation={() => handleUseCurrentLocation(false)}
            onClearLocalData={handleClearLocalData}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeRequestsCount={activeRequestsCount}
      />

      <FacilityDetailsModal
        facility={detailsFacility}
        userLocation={geo.coords}
        onClose={() => setDetailsFacility(null)}
        onRequestHere={(fac) => handleOpenRequestModal(fac)}
        onCopySuccess={(msg) => pushToast(msg, undefined, 'success')}
      />

      <EmergencyRequestModal
        open={requestModalOpen}
        prefillFacility={requestPrefill}
        defaultBloodGroup={userProfile.bloodGroup}
        defaultPhone={userProfile.phone}
        onClose={() => setRequestModalOpen(false)}
        onSubmit={handleSubmitRequest}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
