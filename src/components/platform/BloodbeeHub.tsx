import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Crosshair,
  Droplets,
  HeartHandshake,
  ShieldAlert,
} from 'lucide-react';
import type { BloodGroup } from '../../types/bloodlink';
import {
  ALL_BLOOD_GROUPS,
  BLOOD_GROUP_GUIDE,
  BLOODBEE_REQUEST_STATUSES,
  getCompatibleDonorGroupsForComponent,
  getCompatibleRecipientGroups,
  type BloodbeeRequestStatus,
} from '../../services/compatibility';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { BloodAvailabilityTable } from './BloodAvailabilityTable';
import { UnifiedBloodAvailabilitySearch } from './UnifiedBloodAvailabilitySearch';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const COMPONENTS = ['Whole Blood', 'PRBC', 'Platelets', 'Plasma', 'FFP', 'Cryoprecipitate'] as const;
const REASONS = ['Surgery', 'Accident', 'Pregnancy-related complications', 'Cancer treatment', 'Anemia', 'Other medical conditions'] as const;

interface StoredBloodbeeReq {
  id: string;
  requestCode: string;
  patientName: string;
  bloodGroup: BloodGroup;
  componentType: string;
  unitsRequired: number;
  emergencyLevel: 'Critical Emergency' | 'Urgent' | 'Normal';
  hospitalName: string;
  city: string;
  state: string;
  country: string;
  status: BloodbeeRequestStatus;
  createdAt: string;
  source: 'server' | 'local_session';
}

interface StoredBloodbeeDonor {
  donorCode: string;
  fullName: string;
  age: number;
  gender: string;
  mobile: string;
  bloodGroup: BloodGroup;
  donatedBefore: string;
  lastDonationDate: string;
  country: string;
  state: string;
  city: string;
  locality: string;
  postalCode: string;
  availabilityMode: string;
  availableToggle: boolean;
  active: boolean;
  registeredAt: string;
}

interface BloodbeeHubProps {
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function genCode(prefix: 'BB-REQ' | 'BB-DNR') {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const r = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${d}-${r}`;
}

export function BloodbeeHub({ backendConnected, onNotify }: BloodbeeHubProps) {
  const [tab, setTab] = useState<'request' | 'donor'>('request');
  const [showFinderFlashcard, setShowFinderFlashcard] = useState(false);
  const [finderSubView, setFinderSubView] = useState<'stock' | 'nearby'>('stock');
  const [savedRequests, setSavedRequests] = useLocalStorage<StoredBloodbeeReq[]>('bloodbee_full_requests_v1', []);
  const [donorRecord, setDonorRecord] = useLocalStorage<StoredBloodbeeDonor | null>('bloodbee_full_donor_v1', null);

  // Request Blood form state
  const [reqBg, setReqBg] = useState<BloodGroup>('O+');
  const [reqComp, setReqComp] = useState<(typeof COMPONENTS)[number]>('Whole Blood');
  const [qtyMode, setQtyMode] = useState<string>('2');
  const [customQty, setCustomQty] = useState<number>(6);
  const [patientName, setPatientName] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [patientGender, setPatientGender] = useState('Prefer not to say');
  const [contactPhone, setContactPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [email, setEmail] = useState('');
  const [hospitalName, setHospitalName] = useState('');
  const [hospitalAddress, setHospitalAddress] = useState('');
  const [country, setCountry] = useState('India');
  const [stateName, setStateName] = useState('Telangana');
  const [city, setCity] = useState('');
  const [locality, setLocality] = useState('');
  const [admissionNo, setAdmissionNo] = useState('');
  const [wardDept, setWardDept] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [doctorPhone, setDoctorPhone] = useState('');
  const [reqDate, setReqDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reqTime, setReqTime] = useState('12:00');
  const [emergencyLevel, setEmergencyLevel] = useState<'Critical Emergency' | 'Urgent' | 'Normal'>('Critical Emergency');
  const [reason, setReason] = useState<(typeof REASONS)[number]>('Surgery');
  const [notes, setNotes] = useState('');
  const [rxDocName, setRxDocName] = useState('');
  const [authDocName, setAuthDocName] = useState('');
  const [reqError, setReqError] = useState<string | null>(null);
  const [submittingReq, setSubmittingReq] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locSource, setLocSource] = useState<'manual' | 'gps'>('manual');
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'detecting' | 'detected' | 'unavailable'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsAddress, setGpsAddress] = useState<string | null>(null);

  const formatStructuredAddress = (
    addr?: {
      road?: string;
      pedestrian?: string;
      neighbourhood?: string;
      suburb?: string;
      quarter?: string;
      city_district?: string;
      village?: string;
      town?: string;
      city?: string;
      municipality?: string;
      state_district?: string;
      county?: string;
      state?: string;
      postcode?: string;
      country?: string;
    },
    displayName?: string,
  ): string => {
    if (!addr) return displayName?.trim() || '';
    const street = addr.road || addr.pedestrian || addr.neighbourhood || '';
    const loc = addr.suburb || addr.quarter || addr.city_district || '';
    const townCity = addr.village || addr.town || addr.city || addr.municipality || '';
    const district = addr.state_district || addr.county || '';
    const parts: string[] = [];
    for (const part of [street, loc, townCity, district, addr.state, addr.postcode, addr.country]) {
      const cleaned = part?.trim();
      if (cleaned && !parts.includes(cleaned)) parts.push(cleaned);
    }
    return parts.join(', ') || displayName?.trim() || '';
  };

  const reverseGeocodeCoords = async (coords: { lat: number; lng: number }, overwriteWard: boolean) => {
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${coords.lat}&lon=${coords.lng}&zoom=16&addressdetails=1`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as {
        display_name?: string;
        address?: {
          road?: string;
          pedestrian?: string;
          neighbourhood?: string;
          suburb?: string;
          quarter?: string;
          city_district?: string;
          village?: string;
          town?: string;
          city?: string;
          municipality?: string;
          state_district?: string;
          county?: string;
          state?: string;
          postcode?: string;
          country?: string;
        };
      };
      const formatted = formatStructuredAddress(d.address, d.display_name);
      if (!formatted) throw new Error('Empty reverse geocode address');
      setGpsAddress(formatted);
      setGpsStatus('detected');
      setGpsError(null);
      setWardDept((prev) => (overwriteWard || !prev.trim() ? formatted : prev));
      const detectedCity = d.address?.village || d.address?.town || d.address?.city || d.address?.municipality || '';
      const detectedLocality = d.address?.suburb || d.address?.neighbourhood || d.address?.quarter || '';
      if (detectedCity) setCity((prev) => prev || detectedCity);
      if (detectedLocality) setLocality((prev) => prev || detectedLocality);
      if (d.address?.state) setStateName((prev) => prev || d.address!.state!);
      if (d.address?.country) setCountry((prev) => prev || d.address!.country!);
    } catch {
      setGpsStatus('detected');
      setGpsAddress(null);
      setGpsError(
        'GPS coordinates captured, but readable address lookup failed. Please type your hospital, ward, or locality manually.',
      );
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawLat = params.get('lat');
    const rawLng = params.get('lng');
    if (rawLat === null && rawLng === null) return;

    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      if (!rawLat || !rawLng) {
        setGpsStatus('unavailable');
        setGpsError('Incomplete URL coordinates: both ?lat=<LAT>&lng=<LNG> are required.');
        return;
      }
      const lat = Number(rawLat);
      const lng = Number(rawLng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        setGpsStatus('unavailable');
        setGpsError('Invalid URL coordinates: latitude must be -90..90 and longitude -180..180.');
        return;
      }
      const coords = { lat, lng };
      setGpsCoords(coords);
      setLocSource('gps');
      setGpsStatus('detecting');
      setGpsError(null);
      const shouldFill = params.get('gps_fill') === '1';
      await reverseGeocodeCoords(coords, shouldFill);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFirstScreenGps = () => {
    if (typeof window !== 'undefined' && !window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
      setGpsStatus('unavailable');
      setGpsError('Browser geolocation requires HTTPS (or localhost). Enter your hospital or locality manually.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('unavailable');
      setGpsError('Your browser does not support geolocation. Please enter your hospital or locality manually.');
      onNotify('GPS unavailable', 'Browser geolocation is unsupported; enter hospital & ward manually.', 'warning');
      return;
    }
    setGpsStatus('detecting');
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setGpsCoords(coords);
        setLocSource('gps');
        void reverseGeocodeCoords(coords, true);
      },
      (err) => {
        setGpsStatus('unavailable');
        if (err.code === 1) {
          setGpsError('Location permission denied. Allow location access in browser settings or enter your address manually.');
          onNotify('GPS permission denied', 'Allow location access or type your admitted hospital manually.', 'warning');
        } else if (err.code === 2) {
          setGpsError('GPS position unavailable. Check device location services or type your address manually.');
        } else if (err.code === 3) {
          setGpsError('Location request timed out. Click Retry Location or type your address manually.');
        } else {
          setGpsError('Unable to detect location. Enter your admitted hospital and ward manually.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };

  // Quick Donor form state
  const [dName, setDName] = useState(donorRecord?.fullName || '');
  const [dAge, setDAge] = useState(donorRecord ? String(donorRecord.age) : '');
  const [dGender, setDGender] = useState(donorRecord?.gender || 'Prefer not to say');
  const [dMobile, setDMobile] = useState(donorRecord?.mobile || '');
  const [dAltMobile, setDAltMobile] = useState('');
  const [dEmail, setDEmail] = useState('');
  const [dBg, setDBg] = useState<BloodGroup>(donorRecord?.bloodGroup || 'O+');
  const [donatedBefore, setDonatedBefore] = useState(donorRecord?.donatedBefore || 'No');
  const [lastDonDate, setLastDonDate] = useState(donorRecord?.lastDonationDate || '');
  const [willing, setWilling] = useState('Yes');
  const [prefLoc, setPrefLoc] = useState('');
  const [prefHosp, setPrefHosp] = useState('');
  const [dCountry, setDCountry] = useState(donorRecord?.country || 'India');
  const [dState, setDState] = useState(donorRecord?.state || 'Telangana');
  const [dCity, setDCity] = useState(donorRecord?.city || '');
  const [dLocality, setDLocality] = useState(donorRecord?.locality || '');
  const [dPin, setDPin] = useState(donorRecord?.postalCode || '');
  const [dAvailMode, setDAvailMode] = useState(donorRecord?.availabilityMode || 'Available now');
  const [dToggle, setDToggle] = useState(donorRecord?.availableToggle ?? true);
  const [screening, setScreening] = useState({
    feelingHealthy: 'Yes',
    recentDonation: 'No',
    recentIllness: 'No',
    takingMedication: 'No',
    advisedNotToDonate: 'No',
    priorComplications: 'No',
  });
  const [dErr, setDErr] = useState<string | null>(null);

  const unitsFinal = qtyMode === 'Other' ? Math.max(1, customQty) : Number(qtyMode);
  const compatInfo = useMemo(
    () => getCompatibleDonorGroupsForComponent(reqBg, reqComp),
    [reqBg, reqComp],
  );
  const recipInfo = useMemo(
    () => getCompatibleRecipientGroups(reqBg, reqComp),
    [reqBg, reqComp],
  );

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqError(null);
    if (!patientName.trim() || contactPhone.replace(/\D/g, '').length < 6 || !hospitalName.trim() || !wardDept.trim() || !city.trim()) {
      setReqError(
        !hospitalName.trim() || !wardDept.trim()
          ? 'Please enter the admitted hospital and ward to continue.'
          : 'Please enter patient name, valid contact number, hospital/ward, and city.',
      );
      return;
    }

    setSubmittingReq(true);
    let requestCode = genCode('BB-REQ');
    let source: 'server' | 'local_session' = 'local_session';
    let id = requestCode;

    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/bloodbee/requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            patientName: patientName.trim(),
            patientAge: patientAge ? Number(patientAge) : undefined,
            patientGender,
            contactPhone: contactPhone.trim(),
            altContactPhone: altPhone.trim() || undefined,
            email: email.trim(),
            bloodGroup: reqBg,
            componentType: reqComp,
            unitsRequired: unitsFinal,
            requiredDate: reqDate,
            requiredTime: reqTime,
            emergencyLevel,
            reason,
            hospitalName: hospitalName.trim(),
            hospitalAddress: hospitalAddress.trim() || undefined,
            admissionNumber: admissionNo.trim() || undefined,
            wardDepartment: wardDept.trim() || undefined,
            doctorName: doctorName.trim() || undefined,
            doctorContact: doctorPhone.trim() || undefined,
            country: country.trim(),
            state: stateName.trim(),
            city: city.trim(),
            locality: locality.trim() || undefined,
            notes: notes.trim(),
            documentFilename: rxDocName || undefined,
            authDocFilename: authDocName || undefined,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { request?: { id: string; requestCode: string } };
          if (data.request) {
            id = data.request.id;
            requestCode = data.request.requestCode;
            source = 'server';
          }
        }
      } catch {
        // Store locally with honest source label
      }
    }

    const newItem: StoredBloodbeeReq = {
      id,
      requestCode,
      patientName: patientName.trim(),
      bloodGroup: reqBg,
      componentType: reqComp,
      unitsRequired: unitsFinal,
      emergencyLevel,
      hospitalName: hospitalName.trim(),
      city: city.trim(),
      state: stateName.trim(),
      country: country.trim(),
      status: 'Pending',
      createdAt: new Date().toISOString(),
      source,
    };
    setSavedRequests((prev) => [newItem, ...prev]);
    setSubmittingReq(false);
    onNotify(
      `Blood Request Submitted (${requestCode})`,
      source === 'server'
        ? 'Saved to PostgreSQL and broadcast to matching network.'
        : 'Saved in local session (backend DB offline). Contact hospital directly for urgent care.',
      source === 'server' ? 'success' : 'warning',
    );
  };

  const handleUpdateReqStatus = async (reqId: string, nextStatus: BloodbeeRequestStatus) => {
    setSavedRequests((prev) =>
      prev.map((r) => (r.id === reqId ? { ...r, status: nextStatus } : r)),
    );
    if (backendConnected) {
      try {
        await fetch(`${API_BASE}/api/bloodbee/requests/${reqId}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        });
      } catch {
        // Keep local feedback
      }
    }
    onNotify(`Request updated to ${nextStatus}`, undefined, 'info');
  };

  const handleRegisterDonor = (e: React.FormEvent) => {
    e.preventDefault();
    setDErr(null);
    const ageNum = Number(dAge);
    if (!dName.trim() || dMobile.replace(/\D/g, '').length < 6 || !dCity.trim()) {
      setDErr('Full name, valid mobile number, and city are required.');
      return;
    }
    if (!Number.isFinite(ageNum) || ageNum < 16 || ageNum > 80) {
      setDErr('Please enter a valid age.');
      return;
    }
    const donorCode = donorRecord?.donorCode || genCode('BB-DNR');
    setDonorRecord({
      donorCode,
      fullName: dName.trim(),
      age: ageNum,
      gender: dGender,
      mobile: dMobile.trim(),
      bloodGroup: dBg,
      donatedBefore,
      lastDonationDate: lastDonDate,
      country: dCountry.trim(),
      state: dState.trim(),
      city: dCity.trim(),
      locality: dLocality.trim(),
      postalCode: dPin.trim(),
      availabilityMode: dAvailMode,
      availableToggle: dToggle,
      active: true,
      registeredAt: new Date().toISOString(),
    });
    onNotify(
      `Donor Registered (${donorCode})`,
      'Final medical eligibility must always be confirmed by blood bank clinicians.',
      'success',
    );
  };

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>Bloodbee — Blood Request &amp; Quick Donor Hub</h2>
          <p className="ll-muted">
            Component-specific blood matching, global location support, 8 request statuses, and voluntary donor registration.
          </p>
        </div>
        <div className="ll-chip-row">
          <button type="button" className={`ll-chip ${tab === 'request' ? 'active' : ''}`} onClick={() => setTab('request')}>
            <Droplets size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} /> Request Blood
          </button>
          <button type="button" className={`ll-chip ${tab === 'donor' ? 'active' : ''}`} onClick={() => setTab('donor')}>
            <HeartHandshake size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} /> Quick Donor
          </button>
        </div>
      </div>

      {tab === 'request' ? (
        showFinderFlashcard ? (
          <div className="uba-shell" style={{ boxShadow: '0 18px 46px rgba(139,16,28,0.16)', borderRadius: 22 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ll-btn ll-btn-outline"
                onClick={() => setShowFinderFlashcard(false)}
              >
                ← Back to Blood Request
              </button>
              <div className="bam-mode-tabs" role="tablist" aria-label="Availability view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={finderSubView === 'stock'}
                  className={`bam-mode-tab ${finderSubView === 'stock' ? 'active' : ''}`}
                  onClick={() => setFinderSubView('stock')}
                >
                  A. Blood Stock Availability (State / District)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={finderSubView === 'nearby'}
                  className={`bam-mode-tab ${finderSubView === 'nearby' ? 'active' : ''}`}
                  onClick={() => setFinderSubView('nearby')}
                >
                  B. Find Blood Near You (Map &amp; Distance)
                </button>
              </div>
              <span className="bf-badge bf-badge-dist" style={{ padding: '6px 12px', fontSize: '0.78rem' }}>
                {reqBg} · {reqComp} ({unitsFinal} unit{unitsFinal === 1 ? '' : 's'}) · {emergencyLevel} · {patientName.trim()}
              </span>
            </div>
            {finderSubView === 'stock' ? (
              <BloodAvailabilityTable
                backendConnected={backendConnected}
                onNotify={onNotify}
                patientContext={{
                  patientName: patientName.trim(),
                  contactPhone: contactPhone.trim(),
                  hospitalName: hospitalName.trim(),
                  wardDept: wardDept.trim(),
                  bloodGroup: reqBg,
                  component: reqComp,
                  unitsRequired: unitsFinal,
                }}
              />
            ) : (
              <UnifiedBloodAvailabilitySearch
                bloodGroup={reqBg}
                componentType={reqComp}
                unitsRequired={unitsFinal}
                patientName={patientName.trim()}
                contactPhone={contactPhone.trim()}
                hospitalHint={[hospitalName.trim(), wardDept.trim()].filter(Boolean).join(', ')}
                cityHint={city.trim()}
                initialCoords={gpsCoords}
                initialLocationSource={locSource}
                activeRequestCode={savedRequests[0]?.requestCode ?? null}
                activeRequestStatus={savedRequests[0]?.status ?? null}
                backendConnected={backendConnected}
                onNotify={onNotify}
              />
            )}
          </div>
        ) : (
        <>
          <form className="ll-card ll-stack-sm" onSubmit={handleSubmitRequest}>
            <div className="ll-field-label">A. Blood Group Selection (Component-Specific Compatibility)</div>
            <div className="bf-bg-grid">
              {ALL_BLOOD_GROUPS.map((bg) => {
                const info = BLOOD_GROUP_GUIDE.find((g) => g.group === bg);
                return (
                  <button
                    key={bg}
                    type="button"
                    className={`bf-bg-card ${reqBg === bg ? 'selected' : ''}`}
                    onClick={() => setReqBg(bg)}
                  >
                    <span>{bg}</span>
                    <small style={{ fontSize: '0.68rem', fontWeight: 600, opacity: 0.85 }}>{info?.rhType}</small>
                  </button>
                );
              })}
            </div>
            <div className="ll-alert-ok" style={{ fontSize: '0.78rem' }}>
              <strong>{reqBg} ({reqComp})</strong> — Compatible donors: <strong>{compatInfo.groups.join(', ')}</strong> · Compatible recipients: <strong>{recipInfo.join(', ')}</strong>
              <div style={{ marginTop: 3 }}>{compatInfo.ruleNote}</div>
            </div>

            <div className="ll-split-2">
              <div>
                <div className="ll-field-label">B. Blood Component &amp; Quantity</div>
                <select className="ll-input" style={{ width: '100%', marginBottom: 8 }} value={reqComp} onChange={(e) => setReqComp(e.target.value as (typeof COMPONENTS)[number])}>
                  {COMPONENTS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <div className="ll-chip-row">
                  {['1', '2', '3', '4', '5', 'Other'].map((q) => (
                    <button key={q} type="button" className={`ll-chip ${qtyMode === q ? 'active' : ''}`} onClick={() => setQtyMode(q)}>
                      {q === 'Other' ? 'Other' : `${q} Unit${q === '1' ? '' : 's'}`}
                    </button>
                  ))}
                  {qtyMode === 'Other' && (
                    <input type="number" min={1} max={50} className="ll-input" style={{ width: 84 }} value={customQty} onChange={(e) => setCustomQty(Math.max(1, Number(e.target.value) || 1))} />
                  )}
                </div>
                <p className="ll-muted" style={{ fontSize: '0.73rem', marginTop: 6 }}>
                  Selected: <strong>{reqBg} · {reqComp} · {unitsFinal} unit(s)</strong>. Blood units refer to blood components — hospital/blood bank must confirm final requirement.
                </p>
              </div>
              <div className="ll-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                <label className="ll-field"><span>Required Date</span><input type="date" className="ll-input" value={reqDate} onChange={(e) => setReqDate(e.target.value)} /></label>
                <label className="ll-field"><span>Required Time</span><input type="time" className="ll-input" value={reqTime} onChange={(e) => setReqTime(e.target.value)} /></label>
                <label className="ll-field"><span>Emergency Level</span>
                  <select className="ll-input" value={emergencyLevel} onChange={(e) => setEmergencyLevel(e.target.value as typeof emergencyLevel)}>
                    <option value="Critical Emergency">Critical Emergency</option>
                    <option value="Urgent">Urgent</option>
                    <option value="Normal">Normal</option>
                  </select>
                </label>
                <label className="ll-field"><span>Reason</span>
                  <select className="ll-input" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
                    {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </label>
              </div>
            </div>

            <div className="ll-field-label" style={{ marginTop: 8 }}>C. Patient, Hospital &amp; International Location Details</div>
            <p className="ll-muted" style={{ fontSize: '0.77rem', margin: '-4px 0 8px' }}>
              Enter clear, accurate details so hospitals and blood banks can verify stock and call back quickly.
            </p>
            <div className="ll-form-grid">
              <label className="ll-field"><span>Patient Full Name *</span><input className="ll-input" required placeholder="e.g., Priya Sharma" value={patientName} onChange={(e) => setPatientName(e.target.value)} /></label>
              <label className="ll-field"><span>Age</span><input type="number" min={0} max={125} className="ll-input" placeholder="Optional" value={patientAge} onChange={(e) => setPatientAge(e.target.value)} /></label>
              <label className="ll-field"><span>Gender</span><select className="ll-input" value={patientGender} onChange={(e) => setPatientGender(e.target.value)}><option>Prefer not to say</option><option>Female</option><option>Male</option><option>Other</option></select></label>
              <label className="ll-field"><span>Contact Number *</span><input type="tel" className="ll-input" required placeholder="e.g., +91 98765 43210" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} /></label>
              <label className="ll-field"><span>Alternative Contact</span><input type="tel" className="ll-input" placeholder="Family / attendant phone" value={altPhone} onChange={(e) => setAltPhone(e.target.value)} /></label>
              <label className="ll-field"><span>Email (optional)</span><input type="email" className="ll-input" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <label className="ll-field"><span>Hospital Name *</span><input className="ll-input" required placeholder="e.g., Apollo Hospitals" value={hospitalName} onChange={(e) => setHospitalName(e.target.value)} /></label>
              <label className="ll-field"><span>Hospital Address</span><input className="ll-input" placeholder="Street, landmark, or area" value={hospitalAddress} onChange={(e) => setHospitalAddress(e.target.value)} /></label>
              <label className="ll-field"><span>Admission # (optional)</span><input className="ll-input" placeholder="e.g., ADM-402 / Bed 7" value={admissionNo} onChange={(e) => setAdmissionNo(e.target.value)} /></label>
              <label className="ll-field">
                <span>Admitted Hospital / Ward <span style={{ color: '#dc2626' }}>*</span></span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    className="ll-input"
                    style={{ flex: 1, minWidth: 200 }}
                    required
                    placeholder="e.g., Apollo Hospitals, Jubilee Hills — ICU Ward"
                    value={wardDept}
                    onChange={(e) => {
                      setWardDept(e.target.value);
                      setLocSource('manual');
                    }}
                  />
                  <button
                    type="button"
                    className="ll-btn ll-btn-outline"
                    style={{ whiteSpace: 'nowrap' }}
                    disabled={gpsStatus === 'detecting'}
                    onClick={handleFirstScreenGps}
                  >
                    <Crosshair size={13} />{' '}
                    {gpsStatus === 'detecting'
                      ? 'Detecting your location...'
                      : gpsStatus === 'detected'
                        ? 'Location detected'
                        : gpsStatus === 'unavailable'
                          ? 'Location unavailable'
                          : 'Use Current GPS'}
                  </button>
                  {gpsStatus === 'unavailable' && (
                    <button
                      type="button"
                      className="ll-btn ll-btn-outline"
                      style={{ whiteSpace: 'nowrap' }}
                      onClick={handleFirstScreenGps}
                    >
                      Retry Location
                    </button>
                  )}
                </div>
                {gpsAddress && (
                  <small className="ll-muted" style={{ display: 'block', marginTop: 4, color: '#15803d', fontSize: '0.73rem' }}>
                    Detected address (editable): {gpsAddress}
                  </small>
                )}
                {gpsError && (
                  <small style={{ display: 'block', marginTop: 4, color: '#b91c1c', fontSize: '0.73rem' }}>
                    {gpsError}
                  </small>
                )}
              </label>
              <label className="ll-field"><span>Doctor&apos;s Name</span><input className="ll-input" placeholder="e.g., Dr. Rao" value={doctorName} onChange={(e) => setDoctorName(e.target.value)} /></label>
              <label className="ll-field"><span>Doctor Contact (optional)</span><input type="tel" className="ll-input" placeholder="Optional" value={doctorPhone} onChange={(e) => setDoctorPhone(e.target.value)} /></label>
              <label className="ll-field"><span>Country</span><input className="ll-input" value={country} onChange={(e) => setCountry(e.target.value)} /></label>
              <label className="ll-field"><span>State / Province</span><input className="ll-input" value={stateName} onChange={(e) => setStateName(e.target.value)} /></label>
              <label className="ll-field"><span>City *</span><input className="ll-input" required placeholder="e.g., Hyderabad" value={city} onChange={(e) => setCity(e.target.value)} /></label>
              <label className="ll-field"><span>Area / Locality</span><input className="ll-input" placeholder="e.g., Jubilee Hills" value={locality} onChange={(e) => setLocality(e.target.value)} /></label>
              <label className="ll-field"><span>Prescription / Requisition</span><input type="file" className="ll-input" onChange={(e) => setRxDocName(e.target.files?.[0]?.name || '')} /></label>
              <label className="ll-field"><span>Hospital Authorization Doc</span><input type="file" className="ll-input" onChange={(e) => setAuthDocName(e.target.files?.[0]?.name || '')} /></label>
            </div>
            <label className="ll-field"><span>Additional Medical Notes</span><textarea rows={2} className="ll-input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

            {reqError && <div className="ll-validation-box">{reqError}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ll-btn ll-btn-outline"
                disabled={!(patientName.trim().length >= 2 && contactPhone.replace(/\D/g, '').length >= 6 && wardDept.trim().length >= 2)}
                onClick={() => setShowFinderFlashcard(true)}
              >
                Finding Blood Near You →
              </button>
              <button type="submit" className="mp-glossy-btn" disabled={submittingReq}>
                {submittingReq ? 'Submitting...' : 'Request Blood'}
              </button>
            </div>
          </form>

          {!(patientName.trim().length >= 2 && contactPhone.replace(/\D/g, '').length >= 6 && wardDept.trim().length >= 2) && (
            <div className="ll-card ll-alert-warn" style={{ fontSize: '0.84rem' }}>
              Please enter the <strong>patient name, contact number, and admitted hospital and ward</strong> above to continue.
            </div>
          )}

          {savedRequests.length > 0 && (
            <div className="ll-card">
              <h3 className="ll-card-title" style={{ marginBottom: 10 }}>Tracked Blood Requests ({savedRequests.length})</h3>
              <div className="ll-stack-sm">
                {savedRequests.map((r) => (
                  <div key={r.id} className="ll-donor-row">
                    <div>
                      <strong>{r.requestCode}</strong> — <span className="ll-blood-pill">{r.bloodGroup}</span> {r.componentType} ({r.unitsRequired} u) · {r.hospitalName}, {r.city}
                      <div className="ll-muted" style={{ fontSize: '0.74rem' }}>
                        {r.emergencyLevel} · Source: {r.source === 'server' ? 'PostgreSQL Live' : 'Local Session'} · Status: <strong>{r.status}</strong>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <select className="ll-input" value={r.status} onChange={(e) => void handleUpdateReqStatus(r.id, e.target.value as BloodbeeRequestStatus)}>
                        {BLOODBEE_REQUEST_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                      </select>
                      {r.status !== 'Cancelled' && (
                        <button type="button" className="ll-btn ll-btn-outline" onClick={() => void handleUpdateReqStatus(r.id, 'Cancelled')}>
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
        )
      ) : (
        <form className="ll-card ll-stack-sm" onSubmit={handleRegisterDonor}>
          {donorRecord && (
            <div className="ll-alert-ok" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span><CheckCircle2 size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} /> Registered Donor ID: <strong>{donorRecord.donorCode}</strong> ({donorRecord.bloodGroup}) — Status: {donorRecord.active ? (donorRecord.availableToggle ? 'Available ON' : 'Paused OFF') : 'Deactivated'}</span>
              <button type="button" className="ll-btn ll-btn-outline" onClick={() => setDonorRecord((prev) => prev ? { ...prev, active: !prev.active } : prev)}>
                {donorRecord.active ? 'Deactivate Profile' : 'Reactivate Profile'}
              </button>
            </div>
          )}

          <div className="ll-field-label">A. Personal &amp; Blood Information</div>
          <div className="ll-form-grid">
            <label className="ll-field"><span>Full Name *</span><input className="ll-input" required value={dName} onChange={(e) => setDName(e.target.value)} /></label>
            <label className="ll-field"><span>Age *</span><input type="number" min={16} max={80} className="ll-input" required value={dAge} onChange={(e) => setDAge(e.target.value)} /></label>
            <label className="ll-field"><span>Gender</span><select className="ll-input" value={dGender} onChange={(e) => setDGender(e.target.value)}><option>Prefer not to say</option><option>Female</option><option>Male</option><option>Other</option></select></label>
            <label className="ll-field"><span>Mobile Number *</span><input type="tel" className="ll-input" required value={dMobile} onChange={(e) => setDMobile(e.target.value)} /></label>
            <label className="ll-field"><span>Alt Mobile (optional)</span><input type="tel" className="ll-input" value={dAltMobile} onChange={(e) => setDAltMobile(e.target.value)} /></label>
            <label className="ll-field"><span>Email (optional)</span><input type="email" className="ll-input" value={dEmail} onChange={(e) => setDEmail(e.target.value)} /></label>
            <label className="ll-field"><span>Blood Group</span><select className="ll-input" value={dBg} onChange={(e) => setDBg(e.target.value as BloodGroup)}>{ALL_BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
            <label className="ll-field"><span>Donated Before?</span><select className="ll-input" value={donatedBefore} onChange={(e) => setDonatedBefore(e.target.value)}><option>No</option><option>Yes</option></select></label>
            <label className="ll-field"><span>Last Donation Date</span><input type="date" className="ll-input" value={lastDonDate} onChange={(e) => setLastDonDate(e.target.value)} /></label>
            <label className="ll-field"><span>Willing to Donate?</span><select className="ll-input" value={willing} onChange={(e) => setWilling(e.target.value)}><option>Yes</option><option>No</option></select></label>
            <label className="ll-field"><span>Preferred Location</span><input className="ll-input" value={prefLoc} onChange={(e) => setPrefLoc(e.target.value)} /></label>
            <label className="ll-field"><span>Preferred Hospital / Bank</span><input className="ll-input" value={prefHosp} onChange={(e) => setPrefHosp(e.target.value)} /></label>
          </div>

          <div className="ll-field-label" style={{ marginTop: 8 }}>B. Location Details (International Supported)</div>
          <div className="ll-form-grid">
            <label className="ll-field"><span>Country</span><input className="ll-input" value={dCountry} onChange={(e) => setDCountry(e.target.value)} /></label>
            <label className="ll-field"><span>State / Province</span><input className="ll-input" value={dState} onChange={(e) => setDState(e.target.value)} /></label>
            <label className="ll-field"><span>City *</span><input className="ll-input" required value={dCity} onChange={(e) => setDCity(e.target.value)} /></label>
            <label className="ll-field"><span>Area / Locality</span><input className="ll-input" value={dLocality} onChange={(e) => setDLocality(e.target.value)} /></label>
            <label className="ll-field"><span>PIN / Postal Code</span><input className="ll-input" value={dPin} onChange={(e) => setDPin(e.target.value)} /></label>
            <label className="ll-field"><span>Availability</span>
              <select className="ll-input" value={dAvailMode} onChange={(e) => setDAvailMode(e.target.value)}>
                <option>Available now</option>
                <option>Available today</option>
                <option>Available this week</option>
                <option>Available on selected dates</option>
                <option>Currently unavailable</option>
              </select>
            </label>
          </div>

          <div className="ll-field-label" style={{ marginTop: 8 }}>C. Preliminary Health Eligibility Questions</div>
          <div className="ll-alert-warn" style={{ fontSize: '0.76rem' }}>
            <ShieldAlert size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            These questions never automatically declare you medically eligible. Final eligibility is determined by qualified blood bank medical personnel.
          </div>
          <div className="ll-form-grid">
            {[
              ['feelingHealthy', 'Are you currently feeling healthy?'],
              ['recentDonation', 'Have you donated blood recently?'],
              ['recentIllness', 'Any recent illness or fever?'],
              ['takingMedication', 'Currently taking medication?'],
              ['advisedNotToDonate', 'Advised not to donate blood?'],
              ['priorComplications', 'Prior donation complications?'],
            ].map(([key, label]) => (
              <label key={key} className="ll-field">
                <span>{label}</span>
                <select className="ll-input" value={screening[key as keyof typeof screening]} onChange={(e) => setScreening((s) => ({ ...s, [key]: e.target.value }))}>
                  <option>Yes</option>
                  <option>No</option>
                </select>
              </label>
            ))}
          </div>

          <label className="ll-check-inline" style={{ marginTop: 8, fontWeight: 700, color: '#172554' }}>
            <input type="checkbox" checked={dToggle} onChange={(e) => setDToggle(e.target.checked)} />
            Available for Blood Donation – {dToggle ? 'ON' : 'OFF'}
          </label>
          {dErr && <div className="ll-validation-box">{dErr}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="mp-glossy-btn">Register as Donor</button>
          </div>
        </form>
      )}
    </div>
  );
}
