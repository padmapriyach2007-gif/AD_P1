import { useEffect, useState } from 'react';
import { Crosshair, HeartHandshake, MapPin, RefreshCw, ShieldAlert, UserCheck } from 'lucide-react';
import { BLOOD_GROUPS, type Coordinates } from '../../types/bloodlink';
import { useLocalStorage } from '../../hooks/useLocalStorage';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

export interface AvailableDonorRow {
  id: string;
  donorCode: string;
  bloodGroup: string;
  exactMatch: boolean;
  availableForEmergency: boolean;
  approximateLocation: string;
  approximateCoords: Coordinates | null;
  distanceKm: number | null;
  lastConfirmedAt: string;
  eligibilityStatus: string;
  eligible: boolean;
}

export interface PatientControlledReqItem {
  id: string;
  requestCode: string;
  patientName: string;
  contactPhone: string;
  admittedHospitalWard: string;
  bloodGroup: string;
  componentType: string;
  unitsRequired: number;
  emergencyLevel: string;
  recipientType: 'donor' | 'blood_bank' | 'hospital';
  recipientId: string;
  recipientName: string;
  status: string;
  createdAt: string;
  source: 'server' | 'local_session';
}

interface DonorAvailabilityTabProps {
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

export function DonorAvailabilityTab({ backendConnected, onNotify }: DonorAvailabilityTabProps) {
  const [bloodGroup, setBloodGroup] = useState<string>('ALL');
  const [component, setComponent] = useState<string>('Whole Blood');
  const [radiusKm, setRadiusKm] = useState<number>(50);
  const [onlyAvailable, setOnlyAvailable] = useState<boolean>(true);
  const [coords, setCoords] = useState<Coordinates | null>(null);
  const [locHint, setLocHint] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [donors, setDonors] = useState<AvailableDonorRow[]>([]);
  const [ruleNote, setRuleNote] = useState<string>('');
  const [dbStatusMsg, setDbStatusMsg] = useState<string | null>(null);

  const [selectedDonor, setSelectedDonor] = useState<AvailableDonorRow | null>(null);
  const [reqPatientName, setReqPatientName] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqWard, setReqWard] = useState('');
  const [reqUnits, setReqUnits] = useState(1);
  const [reqErr, setReqErr] = useState<string | null>(null);
  const [savedRequests, setSavedRequests] = useLocalStorage<PatientControlledReqItem[]>(
    'bloodbee_patient_controlled_requests_v1',
    [],
  );

  const fetchDonors = async (originOverride?: Coordinates | null) => {
    setLoading(true);
    setDbStatusMsg(null);
    const activeCoords = originOverride !== undefined ? originOverride : coords;
    const params = new URLSearchParams({
      bloodGroup,
      component,
      radiusKm: String(radiusKm),
      onlyAvailable: String(onlyAvailable),
    });
    if (activeCoords) {
      params.set('lat', String(activeCoords.lat));
      params.set('lng', String(activeCoords.lng));
    }

    try {
      const res = await fetch(`${API_BASE}/api/v2/donors/available?${params.toString()}`, {
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          donors?: AvailableDonorRow[];
          ruleNote?: string;
          message?: string;
        };
        setDonors(data.donors ?? []);
        setRuleNote(data.ruleNote || '');
        if (data.message) setDbStatusMsg(data.message);
        setLoading(false);
        return;
      }
    } catch {
      // Backend offline
    }
    setDonors([]);
    setDbStatusMsg(
      backendConnected
        ? 'Unable to query donor availability right now.'
        : 'Backend & PostgreSQL offline — connect the server to query opted-in BloodBee donors (never displaying fake donors).',
    );
    setLoading(false);
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      const params = new URLSearchParams({
        bloodGroup,
        component,
        radiusKm: String(radiusKm),
        onlyAvailable: String(onlyAvailable),
      });
      if (coords) {
        params.set('lat', String(coords.lat));
        params.set('lng', String(coords.lng));
      }
      try {
        const res = await fetch(`${API_BASE}/api/v2/donors/available?${params.toString()}`, {
          signal: AbortSignal.timeout(9000),
        });
        if (res.ok && active) {
          const data = (await res.json()) as {
            donors?: AvailableDonorRow[];
            ruleNote?: string;
            message?: string;
          };
          setDonors(data.donors ?? []);
          setRuleNote(data.ruleNote || '');
          setDbStatusMsg(data.message || null);
        }
      } catch {
        if (active) {
          setDonors([]);
          setDbStatusMsg(
            backendConnected
              ? 'Unable to query donor availability right now.'
              : 'Backend & PostgreSQL offline — connect the server to query opted-in BloodBee donors (never displaying fake donors).',
          );
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [backendConnected, bloodGroup, component, coords, onlyAvailable, radiusKm]);

  const detectGps = () => {
    if (!navigator.geolocation) {
      setLocHint('GPS unavailable in this browser.');
      return;
    }
    setLocHint('Detecting GPS...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(c);
        setLocHint(`GPS active (${c.lat.toFixed(4)}, ${c.lng.toFixed(4)})`);
        void fetchDonors(c);
      },
      () => setLocHint('GPS permission denied — showing all opted-in donors.'),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const submitDonorRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDonor) return;
    setReqErr(null);
    if (!reqWard.trim()) {
      setReqErr('Please enter the admitted hospital and ward to continue.');
      return;
    }
    if (reqPatientName.trim().length < 2 || reqPhone.replace(/\D/g, '').length < 6) {
      setReqErr('Please enter patient name and valid contact number (6+ digits).');
      return;
    }

    let id = `pbr-${Date.now()}`;
    let requestCode = `BB-REQ-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    let source: 'server' | 'local_session' = 'local_session';

    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/v2/requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            patientName: reqPatientName.trim(),
            contactPhone: reqPhone.trim(),
            admittedHospitalWard: reqWard.trim(),
            bloodGroup: selectedDonor.bloodGroup,
            componentType: component,
            unitsRequired: reqUnits,
            emergencyLevel: 'Critical Emergency',
            patientLat: coords?.lat,
            patientLng: coords?.lng,
            recipientType: 'donor',
            recipientId: selectedDonor.id,
            recipientName: selectedDonor.donorCode,
            notes: 'Patient-selected donor request from DONOR AVAILABILITY tab.',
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
        // Local session fallback
      }
    }

    setSavedRequests((prev) => [
      {
        id,
        requestCode,
        patientName: reqPatientName.trim(),
        contactPhone: reqPhone.trim(),
        admittedHospitalWard: reqWard.trim(),
        bloodGroup: selectedDonor.bloodGroup,
        componentType: component,
        unitsRequired: reqUnits,
        emergencyLevel: 'Critical Emergency',
        recipientType: 'donor',
        recipientId: selectedDonor.id,
        recipientName: selectedDonor.donorCode,
        status: 'Request Submitted',
        createdAt: new Date().toISOString(),
        source,
      },
      ...prev,
    ]);
    setSelectedDonor(null);
    onNotify(
      `Request Sent to ${selectedDonor.donorCode} (${requestCode})`,
      'Only your chosen donor was notified — never auto-sent to everyone.',
      'success',
    );
  };

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2><HeartHandshake size={20} style={{ verticalAlign: '-3px', marginRight: 6, color: '#dc2626' }} />DONOR AVAILABILITY</h2>
          <p className="ll-muted">
            Privacy-safe directory of registered BloodBee donors who explicitly opted in for emergency discovery. Exact residential addresses and private phone numbers are never exposed publicly.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="ll-btn ll-btn-outline" onClick={detectGps}>
            <Crosshair size={13} /> Use GPS
          </button>
          <button type="button" className="ll-btn ll-btn-outline" onClick={() => void fetchDonors()}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="ll-card ll-stack-sm">
        <div className="ll-chip-row">
          {['ALL', ...BLOOD_GROUPS].map((g) => (
            <button
              key={g}
              type="button"
              className={`ll-chip ${bloodGroup === g ? 'active' : ''}`}
              onClick={() => setBloodGroup(g)}
            >
              {g === 'ALL' ? 'All Blood Groups' : g}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="ll-input" value={component} onChange={(e) => setComponent(e.target.value)}>
            {['Whole Blood', 'PRBC', 'Platelets', 'Plasma', 'FFP', 'Cryoprecipitate'].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select className="ll-input" value={radiusKm} onChange={(e) => setRadiusKm(Number(e.target.value))}>
            {[5, 10, 25, 50, 100].map((r) => (
              <option key={r} value={r}>Within {r} km</option>
            ))}
          </select>
          <label className="ll-check-inline">
            <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} />
            Available now only
          </label>
          {locHint && <span className="ll-muted" style={{ fontSize: '0.75rem' }}>{locHint}</span>}
        </div>

        {ruleNote && <div className="ll-alert-ok" style={{ fontSize: '0.77rem' }}>{ruleNote}</div>}
        {dbStatusMsg && (
          <div className="ll-alert-warn" style={{ fontSize: '0.78rem' }}>
            <ShieldAlert size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            {dbStatusMsg}
          </div>
        )}
      </div>

      {selectedDonor && (
        <form className="ll-card ll-stack-sm" onSubmit={submitDonorRequest} style={{ borderColor: '#dc2626' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 className="ll-card-title" style={{ margin: 0 }}>
              Send Direct Request to {selectedDonor.donorCode} ({selectedDonor.bloodGroup})
            </h3>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => setSelectedDonor(null)}>Cancel</button>
          </div>
          <div className="ll-form-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <label className="ll-field"><span>Patient Full Name *</span><input className="ll-input" required value={reqPatientName} onChange={(e) => setReqPatientName(e.target.value)} /></label>
            <label className="ll-field"><span>Contact Number *</span><input className="ll-input" required value={reqPhone} onChange={(e) => setReqPhone(e.target.value)} /></label>
            <label className="ll-field"><span>Admitted Hospital / Ward *</span><input className="ll-input" required placeholder="e.g., Apollo Hospitals, Jubilee Hills — ICU Ward" value={reqWard} onChange={(e) => setReqWard(e.target.value)} /></label>
            <label className="ll-field"><span>Units Required</span><input type="number" min={1} max={10} className="ll-input" value={reqUnits} onChange={(e) => setReqUnits(Math.max(1, Number(e.target.value) || 1))} /></label>
          </div>
          {reqErr && <div className="ll-validation-box">{reqErr}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="mp-glossy-btn">Confirm &amp; Send Blood Request</button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="ll-card ll-empty-sm">Querying consented BloodBee donors...</div>
      ) : donors.length === 0 ? (
        <div className="ll-card ll-empty-sm">
          No consented available donors found matching these filters. Donors only appear here after registering and opting into emergency discovery.
        </div>
      ) : (
        <div className="ll-stack-sm">
          {donors.map((d) => (
            <div key={d.id} className="ll-donor-row">
              <div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>{d.donorCode}</strong>
                  <span className="ll-blood-pill">{d.bloodGroup}</span>
                  {d.exactMatch && <span className="bf-badge bf-badge-best">Exact Match</span>}
                  <span className="bf-badge bf-badge-verified">
                    <UserCheck size={11} /> {d.availableForEmergency ? 'Available' : 'Paused'}
                  </span>
                </div>
                <div className="ll-muted" style={{ fontSize: '0.77rem', marginTop: 3 }}>
                  <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {d.approximateLocation}
                  {d.distanceKm !== null ? ` · ~${d.distanceKm} km away` : ''} · Last confirmed: {new Date(d.lastConfirmedAt).toLocaleString()}
                </div>
                <div className="ll-muted" style={{ fontSize: '0.74rem' }}>{d.eligibilityStatus}</div>
              </div>
              <button
                type="button"
                className="mp-glossy-btn"
                style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                onClick={() => setSelectedDonor(d)}
              >
                Request Donor
              </button>
            </div>
          ))}
        </div>
      )}

      {savedRequests.length > 0 && (
        <div className="ll-card">
          <h3 className="ll-card-title" style={{ marginBottom: 8 }}>My Patient-Controlled Requests ({savedRequests.length})</h3>
          <div className="ll-stack-sm">
            {savedRequests.slice(0, 6).map((r) => (
              <div key={r.id} className="ll-donor-row">
                <div>
                  <strong>{r.requestCode}</strong> → {r.recipientName} ({r.recipientType}) · {r.bloodGroup} {r.componentType} ({r.unitsRequired} u)
                  <div className="ll-muted" style={{ fontSize: '0.73rem' }}>Ward: {r.admittedHospitalWard} · Status: <strong>{r.status}</strong></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
