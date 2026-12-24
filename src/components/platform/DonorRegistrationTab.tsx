import { useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import {
  CheckCircle2,
  Crosshair,
  HeartHandshake,
  Lock,
  PhoneCall,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { BloodGroup } from '../../types/bloodlink';
import { ALL_BLOOD_GROUPS, getCompatibleDonorGroupsForComponent } from '../../services/compatibility';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { BloodBagSvg } from './BloodCompatibilityGuide';
import { DonorHistoryPanel } from './DonorHistoryPanel';
import '../../styles/donorTab.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

export type DonorEligibilityStatus =
  | 'Preliminary Eligible'
  | 'Temporarily Not Eligible'
  | 'Medical Screening Required';

export interface RegisteredDonorProfile {
  id: string;
  donorCode: string;
  fullName: string;
  phone: string;
  phoneVerified: boolean;
  bloodGroup: BloodGroup;
  age: number;
  weightKg: number;
  city: string;
  lat: number | null;
  lng: number | null;
  neverDonated: boolean;
  lastDonationDate: string | null;
  consentNotifications: boolean;
  availableForEmergency: boolean;
  preferredContactMethod: 'Phone Call' | 'SMS' | 'WhatsApp' | 'Email';
  locationSharingEnabled: boolean;
  altPhone: string;
  additionalNotes: string;
  eligibilityStatus: DonorEligibilityStatus;
  createdAt: string;
}

interface ActiveEmergencyRequest {
  id: string;
  requestCode: string;
  patientName: string;
  bloodGroup: BloodGroup;
  componentType?: string;
  unitsRequired: number;
  hospitalName: string;
  city: string;
  emergencyLevel: string;
  status: string;
  createdAt: string;
}

interface DonorRegistrationTabProps {
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function evaluatePreliminaryEligibility(params: {
  ageStr: string;
  weightStr: string;
  neverDonated: boolean;
  lastDonationDate: string;
}): {
  status: DonorEligibilityStatus;
  daysSinceLast: number | null;
  daysRemaining: number;
  reasons: string[];
} {
  const age = Number(params.ageStr);
  const weight = Number(params.weightStr);
  if (!Number.isFinite(age) || age <= 0 || !Number.isFinite(weight) || weight <= 0) {
    return {
      status: 'Medical Screening Required',
      daysSinceLast: null,
      daysRemaining: 0,
      reasons: ['Enter age and weight to run preliminary eligibility validation.'],
    };
  }
  const reasons: string[] = [];
  let daysSinceLast: number | null = null;
  let daysRemaining = 0;

  if (!params.neverDonated) {
    if (!params.lastDonationDate) {
      return {
        status: 'Medical Screening Required',
        daysSinceLast: null,
        daysRemaining: 0,
        reasons: ['Select your Last Donation Date or check "Never Donated".'],
      };
    }
    const lastDateObj = new Date(params.lastDonationDate);
    if (Number.isNaN(lastDateObj.getTime())) {
      return {
        status: 'Medical Screening Required',
        daysSinceLast: null,
        daysRemaining: 0,
        reasons: ['Last donation date is invalid.'],
      };
    }
    const now = new Date();
    const lastMid = Date.UTC(lastDateObj.getUTCFullYear(), lastDateObj.getUTCMonth(), lastDateObj.getUTCDate());
    const nowMid = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    daysSinceLast = Math.max(0, Math.floor((nowMid - lastMid) / 86400000));
    daysRemaining = Math.max(0, 90 - daysSinceLast);
    if (daysRemaining > 0) {
      reasons.push(
        `You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation.`,
      );
    }
  }

  if (age < 18 || age > 65) reasons.push('Age must be between 18 and 65 years.');
  if (weight < 50) reasons.push('Minimum weight of 50 kg is required.');

  return {
    status: reasons.length > 0 ? 'Temporarily Not Eligible' : 'Preliminary Eligible',
    daysSinceLast,
    daysRemaining,
    reasons,
  };
}

export function DonorRegistrationTab({ backendConnected, onNotify }: DonorRegistrationTabProps) {
  const [donorProfile, setDonorProfile] = useLocalStorage<RegisteredDonorProfile | null>(
    'bloodbee_minimal_donor_v1',
    null,
  );
  const [sentResponses, setSentResponses] = useLocalStorage<Record<string, string>>(
    'bloodbee_donor_responses_v1',
    {},
  );

  // Mandatory fields
  const [fullName, setFullName] = useState(donorProfile?.fullName || '');
  const [phone, setPhone] = useState(donorProfile?.phone || '');
  const [otpInput, setOtpInput] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpHint, setOtpHint] = useState<string | null>(null);
  const [phoneVerified, setPhoneVerified] = useState(donorProfile?.phoneVerified ?? false);
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>(donorProfile?.bloodGroup || 'O+');
  const [compMode, setCompMode] = useState<'rbc' | 'plasma' | 'whole'>('rbc');
  const [age, setAge] = useState(donorProfile ? String(donorProfile.age) : '');
  const [weightKg, setWeightKg] = useState(donorProfile ? String(donorProfile.weightKg) : '');
  const [city, setCity] = useState(donorProfile?.city || '');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    donorProfile?.lat && donorProfile?.lng ? { lat: donorProfile.lat, lng: donorProfile.lng } : null,
  );
  const [neverDonated, setNeverDonated] = useState(donorProfile?.neverDonated ?? false);
  const [lastDonationDate, setLastDonationDate] = useState(donorProfile?.lastDonationDate || '');
  const [consentNotifications, setConsentNotifications] = useState(
    donorProfile?.consentNotifications ?? false,
  );

  // Optional fields & Availability toggle
  const [availableForEmergency, setAvailableForEmergency] = useState(
    donorProfile?.availableForEmergency ?? true,
  );
  const [preferredContactMethod, setPreferredContactMethod] = useState<
    'Phone Call' | 'SMS' | 'WhatsApp' | 'Email'
  >(donorProfile?.preferredContactMethod || 'Phone Call');
  const [locationSharingEnabled, setLocationSharingEnabled] = useState(
    donorProfile?.locationSharingEnabled ?? false,
  );
  const [altPhone, setAltPhone] = useState(donorProfile?.altPhone || '');
  const [additionalNotes, setAdditionalNotes] = useState(donorProfile?.additionalNotes || '');

  const [donorSection, setDonorSection] = useState<'profile' | 'history'>('profile');
  const [todayIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [locating, setLocating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeRequests, setActiveRequests] = useState<ActiveEmergencyRequest[]>([]);

  const eligibility = useMemo(
    () => evaluatePreliminaryEligibility({ ageStr: age, weightStr: weightKg, neverDonated, lastDonationDate }),
    [age, weightKg, neverDonated, lastDonationDate],
  );

  // Load authoritative DB eligibility on mount/refresh so 90-day lock cannot be bypassed by refreshing
  useEffect(() => {
    if (!backendConnected) return;
    const idParam = donorProfile?.id ? `donorId=${encodeURIComponent(donorProfile.id)}` : '';
    const phoneParam = phone.replace(/\D/g, '').length >= 6 ? `phone=${encodeURIComponent(phone.trim())}` : '';
    const qs = [idParam, phoneParam].filter(Boolean).join('&');
    if (!qs) return;
    let cancelled = false;
    void fetch(`${API_BASE}/api/donors/eligibility?${qs}`, { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { lastDonationDate?: string | null } | null) => {
        if (!cancelled && data?.lastDonationDate) {
          setNeverDonated(false);
          setLastDonationDate((prev) => (!prev || data.lastDonationDate! > prev ? data.lastDonationDate! : prev));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [backendConnected, donorProfile?.id, phone]);

  // Load matching active emergency requests & subscribe via Socket.IO for live updates
  useEffect(() => {
    if (!backendConnected) return;
    let cancelled = false;
    const loadRequests = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/bloodbee/requests`, { signal: AbortSignal.timeout(6000) });
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { requests?: ActiveEmergencyRequest[] };
          setActiveRequests(data.requests ?? []);
        }
      } catch {
        // Offline cleanly
      }
    };
    void loadRequests();

    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    socket.on('bloodbee:request_created', (req: ActiveEmergencyRequest) => {
      setActiveRequests((prev) => (prev.some((x) => x.id === req.id) ? prev : [req, ...prev]));
    });
    socket.on('donor:response', (resp: { requestId: string; responseType: string }) => {
      setSentResponses((prev) => ({ ...prev, [resp.requestId]: resp.responseType }));
    });
    return () => {
      cancelled = true;
      socket.disconnect();
    };
  }, [backendConnected, setSentResponses]);

  const matchingRequests = useMemo(() => {
    if (!donorProfile || !availableForEmergency || !consentNotifications) return [];
    const seenIds = new Set<string>();
    return activeRequests.filter((r) => {
      if (seenIds.has(r.id)) return false;
      seenIds.add(r.id);
      if (r.status === 'Fulfilled' || r.status === 'Cancelled' || r.status === 'Closed') return false;
      const compat = getCompatibleDonorGroupsForComponent(r.bloodGroup, r.componentType || 'Whole Blood').groups;
      if (!compat.includes(bloodGroup)) return false;
      if (city.trim() && r.city && !r.city.toLowerCase().includes(city.trim().toLowerCase()) && !city.trim().toLowerCase().includes(r.city.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [activeRequests, donorProfile, availableForEmergency, consentNotifications, bloodGroup, city]);

  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      onNotify('GPS unavailable', 'Type your city or locality manually.', 'warning');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(c);
        try {
          const r = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${c.lat}&lon=${c.lng}&zoom=14&addressdetails=1`,
            { signal: AbortSignal.timeout(7000) },
          );
          if (r.ok) {
            const d = (await r.json()) as {
              address?: { city?: string; town?: string; village?: string; suburb?: string; state?: string };
              display_name?: string;
            };
            const label =
              [d.address?.suburb, d.address?.city || d.address?.town || d.address?.village, d.address?.state]
                .filter(Boolean)
                .join(', ') || d.display_name || '';
            if (label) setCity(label);
          }
        } catch {
          // Keep coords even if reverse geocode fails
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        onNotify('Location permission denied', 'Enter your city or current location manually.', 'warning');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleSendOtp = async () => {
    if (phone.replace(/\D/g, '').length < 6) {
      setFormError('Enter a valid Mobile Number before requesting an OTP.');
      return;
    }
    setFormError(null);
    if (!backendConnected) {
      setFormError('OTP verification requires an active backend connection.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/donors/otp/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone.trim() }),
      });
      const data = (await res.json()) as { sent?: boolean; verificationCodeHint?: string; error?: string };
      if (!res.ok) {
        setFormError(data.error || 'Could not send OTP.');
        return;
      }
      setOtpSent(true);
      setOtpHint(data.verificationCodeHint ?? null);
      onNotify('OTP Sent', 'Enter the 6-digit verification code sent to your mobile number.', 'info');
    } catch {
      setFormError('Unable to reach OTP service right now.');
    }
  };

  const handleVerifyOtp = async () => {
    if (otpInput.trim().length !== 6) {
      setFormError('Enter the 6-digit OTP.');
      return;
    }
    setFormError(null);
    try {
      const res = await fetch(`${API_BASE}/api/donors/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phone.trim(), otp: otpInput.trim() }),
      });
      const data = (await res.json()) as { verified?: boolean; error?: string };
      if (!res.ok || !data.verified) {
        setFormError(data.error || 'Invalid OTP.');
        return;
      }
      setPhoneVerified(true);
      setOtpHint(null);
      onNotify('Mobile Verified', 'Your mobile number is verified.', 'success');
    } catch {
      setFormError('Unable to verify OTP right now.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (fullName.trim().length < 2) {
      setFormError('Please enter your Full Name.');
      return;
    }
    if (phone.replace(/\D/g, '').length < 6) {
      setFormError('Please enter a valid Mobile Number.');
      return;
    }
    if (backendConnected && !phoneVerified) {
      setFormError('Please verify your Mobile Number using the OTP button before submitting.');
      return;
    }
    const ageNum = Number(age);
    const weightNum = Number(weightKg);
    if (!Number.isFinite(ageNum) || ageNum < 16 || ageNum > 80) {
      setFormError('Please enter a valid Age (16–80 years).');
      return;
    }
    if (!Number.isFinite(weightNum) || weightNum < 30 || weightNum > 250) {
      setFormError('Please enter a valid Weight (kg).');
      return;
    }
    if (city.trim().length < 2) {
      setFormError('Please enter or detect your City / Current Location.');
      return;
    }
    if (!neverDonated && !lastDonationDate) {
      setFormError('Select your Last Donation Date or check "Never Donated".');
      return;
    }
    if (!consentNotifications) {
      setFormError('Please consent to receive emergency donor notifications to register.');
      return;
    }

    setSaving(true);
    let id = donorProfile?.id || `donor-${Date.now()}`;
    const donorCode = donorProfile?.donorCode || `BB-DNR-${String(Date.now()).slice(-6)}`;

    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/donors/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: fullName.trim(),
            bloodGroup,
            phone: phone.trim(),
            age: ageNum,
            weightKg: weightNum,
            city: city.trim(),
            lat: coords?.lat ?? null,
            lng: coords?.lng ?? null,
            neverDonated,
            lastDonationDate: neverDonated ? null : lastDonationDate,
            consentNotifications,
            availableForEmergency,
            preferredContactMethod,
            locationSharingEnabled,
            altPhone: altPhone.trim() || null,
            additionalNotes: additionalNotes.trim() || null,
          }),
        });
        const data = (await res.json()) as { donor?: { id: string }; error?: string };
        if (!res.ok) {
          setFormError(data.error || 'Registration failed.');
          setSaving(false);
          return;
        }
        if (data.donor?.id) id = data.donor.id;
      } catch {
        setFormError('Unable to reach server to save donor profile.');
        setSaving(false);
        return;
      }
    }

    const saved: RegisteredDonorProfile = {
      id,
      donorCode,
      fullName: fullName.trim(),
      phone: phone.trim(),
      phoneVerified,
      bloodGroup,
      age: ageNum,
      weightKg: weightNum,
      city: city.trim(),
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      neverDonated,
      lastDonationDate: neverDonated ? null : lastDonationDate,
      consentNotifications,
      availableForEmergency,
      preferredContactMethod,
      locationSharingEnabled,
      altPhone: altPhone.trim(),
      additionalNotes: additionalNotes.trim(),
      eligibilityStatus: eligibility.status,
      createdAt: donorProfile?.createdAt || new Date().toISOString(),
    };
    setDonorProfile(saved);
    setSaving(false);
    onNotify('Donor Registered', `${saved.fullName} (${saved.bloodGroup}) — ${eligibility.status}.`, 'success');
  };

  const handleEmergencyResponse = async (
    reqId: string,
    responseType: 'coming' | 'not_available' | 'contact_me',
    label: string,
  ) => {
    if (!donorProfile) return;
    if (sentResponses[reqId] === responseType) return; // Prevent duplicate identical notifications

    if (backendConnected) {
      try {
        await fetch(`${API_BASE}/api/platform/requests/${reqId}/donor-response`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            donorId: donorProfile.id,
            responseType,
            message: `${donorProfile.fullName} (${donorProfile.bloodGroup}) responded: ${label}`,
          }),
        });
      } catch {
        // Still update local feedback cleanly
      }
    }
    setSentResponses((prev) => ({ ...prev, [reqId]: responseType }));
    onNotify('Response Recorded', `Sent "${label}" to requester.`, 'success');
  };

  const eligBadgeStyle =
    eligibility.status === 'Preliminary Eligible'
      ? { background: '#dcfce7', color: '#166534', border: '1px solid #86efac' }
      : eligibility.status === 'Temporarily Not Eligible'
        ? { background: '#ffedd5', color: '#9a3412', border: '1px solid #fdba74' }
        : { background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' };

  return (
    <div className="dnr-tab-scope ll-stack-sm">
      <div className="bam-mode-tabs" role="tablist" aria-label="Donor workspace section">
        <button
          type="button"
          className={`bam-mode-tab ${donorSection === 'profile' ? 'active' : ''}`}
          onClick={() => setDonorSection('profile')}
        >
          Donor Registration &amp; Matching
        </button>
        <button
          type="button"
          className={`bam-mode-tab ${donorSection === 'history' ? 'active' : ''}`}
          onClick={() => setDonorSection('history')}
        >
          Donor History &amp; Dashboard
        </button>
      </div>

      {donorSection === 'history' ? (
        <DonorHistoryPanel
          backendConnected={backendConnected}
          donorId={donorProfile?.id}
          donorPhone={donorProfile?.phone || phone}
        />
      ) : (
        <>
      <form className="ll-card ll-stack-sm" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, color: '#520812', display: 'flex', alignItems: 'center', gap: 8 }}>
              <HeartHandshake size={18} color="#dc2626" /> Donor Registration
            </h3>
            <p className="ll-muted" style={{ margin: '2px 0 0', fontSize: '0.78rem' }}>
              Simple, quick registration. Fields marked <span style={{ color: '#dc2626', fontWeight: 800 }}>*</span> are mandatory.
            </p>
          </div>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 12px',
              borderRadius: 999,
              background: availableForEmergency ? '#fef2f2' : '#f8fafc',
              border: `1px solid ${availableForEmergency ? '#fca5a5' : '#cbd5e1'}`,
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={availableForEmergency}
              onChange={(e) => setAvailableForEmergency(e.target.checked)}
            />
            Status: {availableForEmergency ? 'Available' : 'Unavailable'}
          </label>
        </div>

        {donorProfile && (
          <div className="ll-alert-ok" style={{ fontSize: '0.8rem' }}>
            <UserCheck size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Registered Donor <strong>{donorProfile.donorCode}</strong> ({donorProfile.bloodGroup}) —{' '}
            <strong>{donorProfile.eligibilityStatus}</strong>
          </div>
        )}

        {/* 1. Mandatory Details */}
        <div className="ll-field-label">1. Mandatory Donor Details</div>
        <div className="ll-field" style={{ marginBottom: 8 }}>
          <span>Select Your Blood Group <span style={{ color: '#dc2626' }}>*</span></span>
          <div className="bam-mode-tabs" role="tablist" aria-label="Component type" style={{ marginTop: 6, marginBottom: 6 }}>
            {([
              ['rbc', 'RED BLOOD CELL'],
              ['plasma', 'PLASMA'],
              ['whole', 'WHOLE BLOOD'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={compMode === key}
                className={`bam-mode-tab ${compMode === key ? 'active' : ''}`}
                onClick={() => setCompMode(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <small className="ll-muted" style={{ fontSize: '0.74rem', marginBottom: 4 }}>
            {compMode === 'plasma'
              ? 'Plasma / FFP follows reverse ABO rules (AB = universal plasma donor, O = universal plasma recipient).'
              : compMode === 'whole'
                ? 'Whole Blood contains both red cells and plasma — exact ABO/Rh match is preferred.'
                : 'Red Blood Cell (PRBC) ABO/Rh compatibility — O- is universal red-cell donor, AB+ is universal recipient.'}
          </small>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))',
              gap: 10,
              marginTop: 6,
            }}
          >
            {ALL_BLOOD_GROUPS.map((g) => {
              const selected = bloodGroup === g;
              const isNeg = g.endsWith('-');
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setBloodGroup(g)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 6,
                    padding: '10px 8px',
                    borderRadius: 14,
                    cursor: 'pointer',
                    background: selected
                      ? 'linear-gradient(160deg, #fff1f2 0%, #ffe4e6 100%)'
                      : '#ffffff',
                    border: selected ? '2px solid #C8102E' : '1px solid #f1d4d8',
                    boxShadow: selected
                      ? '0 8px 20px rgba(200, 16, 46, 0.16)'
                      : '0 2px 8px rgba(15, 23, 42, 0.04)',
                    transition: 'all 180ms ease',
                  }}
                >
                  <BloodBagSvg group={g} isPlasma={compMode === 'plasma'} size={62} />
                  <span
                    style={{
                      fontSize: '0.62rem',
                      fontWeight: 800,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: isNeg ? '#eff6ff' : '#fef2f2',
                      color: isNeg ? '#1e40af' : '#991b1b',
                      border: `1px solid ${isNeg ? '#bfdbfe' : '#fecaca'}`,
                    }}
                  >
                    {isNeg ? 'RH-NEGATIVE' : 'RH-POSITIVE'}
                  </span>
                  <strong style={{ fontSize: '0.88rem', color: selected ? '#C8102E' : '#252B36' }}>
                    {selected ? `✓ ${g}` : g}
                  </strong>
                </button>
              );
            })}
          </div>
        </div>

        <div className="ll-form-grid">
          <label className="ll-field">
            <span>Full Name <span style={{ color: '#dc2626' }}>*</span></span>
            <input className="ll-input" required placeholder="e.g., Rahul Verma" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </label>

          <label className="ll-field">
            <span>Age (years) <span style={{ color: '#dc2626' }}>*</span></span>
            <input type="number" min={16} max={80} required className="ll-input" placeholder="18–65" value={age} onChange={(e) => setAge(e.target.value)} />
          </label>

          <label className="ll-field">
            <span>Weight (kg) <span style={{ color: '#dc2626' }}>*</span></span>
            <input type="number" min={30} max={250} required className="ll-input" placeholder="e.g., 65" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} />
          </label>

          <label className="ll-field" style={{ gridColumn: 'span 2' }}>
            <span>Mobile Number (OTP Verified) <span style={{ color: '#dc2626' }}>*</span></span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                type="tel"
                className="ll-input"
                style={{ flex: 1, minWidth: 160 }}
                required
                placeholder="e.g., +91 98765 43210"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setPhoneVerified(false);
                }}
              />
              {!phoneVerified ? (
                <button type="button" className="ll-btn ll-btn-outline" onClick={() => void handleSendOtp()}>
                  {otpSent ? 'Resend OTP' : 'Send OTP'}
                </button>
              ) : (
                <span className="bam-status-pill bam-status-available">
                  <CheckCircle2 size={12} /> Verified
                </span>
              )}
              {otpSent && !phoneVerified && (
                <>
                  <input
                    className="ll-input"
                    style={{ width: 110 }}
                    maxLength={6}
                    placeholder="6-digit OTP"
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                  />
                  <button type="button" className="mp-glossy-btn" style={{ padding: '6px 12px' }} onClick={() => void handleVerifyOtp()}>
                    Verify OTP
                  </button>
                </>
              )}
            </div>
            {otpHint && (
              <small className="ll-muted" style={{ fontSize: '0.72rem' }}>
                Dev test OTP hint: <strong>{otpHint}</strong>
              </small>
            )}
          </label>

          <label className="ll-field" style={{ gridColumn: 'span 2' }}>
            <span>City / Current Location <span style={{ color: '#dc2626' }}>*</span></span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                className="ll-input"
                style={{ flex: 1, minWidth: 180 }}
                required
                placeholder="e.g., Guntur, Andhra Pradesh"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
              <button type="button" className="ll-btn ll-btn-outline" onClick={handleDetectLocation}>
                <Crosshair size={13} /> {locating ? 'Detecting...' : 'Detect Location'}
              </button>
            </div>
          </label>

          <label className="ll-field">
            <span>Last Donation Date <span style={{ color: '#dc2626' }}>*</span></span>
            <input
              type="date"
              className="ll-input"
              disabled={neverDonated}
              value={neverDonated ? '' : lastDonationDate}
              max={todayIso}
              onChange={(e) => setLastDonationDate(e.target.value)}
            />
          </label>

          <div className="ll-field" style={{ justifyContent: 'flex-end' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', fontWeight: 700, paddingBottom: 8 }}>
              <input
                type="checkbox"
                checked={neverDonated}
                onChange={(e) => setNeverDonated(e.target.checked)}
              />
              Never Donated Before
            </label>
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '0.82rem', color: '#1f2937', marginTop: 4 }}>
          <input
            type="checkbox"
            checked={consentNotifications}
            onChange={(e) => setConsentNotifications(e.target.checked)}
          />
          <span>
            I consent to receive emergency blood donor notifications for compatible requests nearby.{' '}
            <span style={{ color: '#dc2626', fontWeight: 800 }}>*</span>
          </span>
        </label>

        {/* 2. Automatic Preliminary Eligibility Validation */}
        <div
          style={{
            borderRadius: 14,
            padding: '14px 16px',
            background: eligibility.daysRemaining > 0 ? '#fef2f2' : '#fff8f8',
            border: eligibility.daysRemaining > 0 ? '1.5px solid #ef4444' : '1px solid #fecaca',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: '0.86rem', color: '#520812', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={15} color="#dc2626" /> 90-Day Donation Eligibility Validation
            </strong>
            <span
              className="bam-status-pill"
              style={
                eligibility.daysRemaining > 0
                  ? { background: '#fee2e2', color: '#991b1b', border: '1px solid #ef4444' }
                  : eligBadgeStyle
              }
            >
              {eligibility.daysRemaining > 0
                ? '❌ NOT ELIGIBLE YET'
                : eligibility.status === 'Preliminary Eligible'
                  ? '✓ PRELIMINARY ELIGIBLE'
                  : eligibility.status}
            </span>
          </div>
          {eligibility.daysRemaining > 0 && eligibility.daysSinceLast !== null ? (
            <div style={{ marginTop: 8, fontSize: '0.8rem', color: '#7f1d1d' }}>
              <div style={{ fontWeight: 700 }}>
                You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation.
              </div>
              <div style={{ marginTop: 4 }}>
                Your previous donation was <strong>{eligibility.daysSinceLast} days</strong> ago. Please wait another{' '}
                <strong>{eligibility.daysRemaining} days</strong> before your next donation.
              </div>
              <div style={{ marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: '0.75rem' }}>
                <span>Days since last donation: <strong>{eligibility.daysSinceLast} days</strong></span>
                <span>Required interval: <strong>90 days</strong></span>
                <span>Remaining waiting period: <strong>{eligibility.daysRemaining} days</strong></span>
              </div>
            </div>
          ) : (
            <div className="ll-muted" style={{ fontSize: '0.78rem', marginTop: 6 }}>
              {neverDonated
                ? 'No previous donation record — Preliminary Eligible.'
                : eligibility.daysSinceLast !== null
                  ? `Your 90-day donation interval has been completed (${eligibility.daysSinceLast} days since last donation).`
                  : 'Select your Last Donation Date or check "Never Donated".'}
            </div>
          )}
          {eligibility.reasons.length > 0 && eligibility.daysRemaining === 0 && (
            <ul style={{ margin: '6px 0 0 18px', fontSize: '0.75rem', color: '#9a3412' }}>
              {eligibility.reasons.map((r) => <li key={r}>{r}</li>)}
            </ul>
          )}
          <div className="ll-muted" style={{ fontSize: '0.72rem', marginTop: 6 }}>
            Final eligibility must be determined through medical screening at the blood bank.
          </div>
        </div>

        {/* 3. Optional Details */}
        <details style={{ border: '1px solid #f1d4d8', borderRadius: 12, padding: '10px 14px', background: '#ffffff' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#520812', fontSize: '0.84rem' }}>
            2. Optional Details &amp; Privacy Permissions (Never blocks registration)
          </summary>
          <div className="ll-form-grid" style={{ marginTop: 10 }}>
            <label className="ll-field">
              <span>Preferred Notification Method</span>
              <select
                className="ll-input"
                value={preferredContactMethod}
                onChange={(e) => setPreferredContactMethod(e.target.value as typeof preferredContactMethod)}
              >
                <option value="Phone Call">Phone Call</option>
                <option value="SMS">SMS</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Email">Email</option>
              </select>
            </label>
            <label className="ll-field">
              <span>Alternative Contact (Optional)</span>
              <input className="ll-input" placeholder="Backup phone or email" value={altPhone} onChange={(e) => setAltPhone(e.target.value)} />
            </label>
            <label className="ll-field" style={{ gridColumn: 'span 2' }}>
              <span>Additional Donor Preferences (Optional)</span>
              <input className="ll-input" placeholder="e.g., Available evenings / weekends" value={additionalNotes} onChange={(e) => setAdditionalNotes(e.target.value)} />
            </label>
          </div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '0.78rem', color: '#475569', marginTop: 8 }}>
            <input
              type="checkbox"
              checked={locationSharingEnabled}
              onChange={(e) => setLocationSharingEnabled(e.target.checked)}
            />
            <span>
              <Lock size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
              <strong>Approximate Location Sharing (Optional):</strong> Shares only an anonymized ~1.2 km zone on the emergency map; your exact street address and phone number are never shown publicly.
            </span>
          </label>
        </details>

        {formError && <div className="ll-validation-box">{formError}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="submit"
            className="mp-glossy-btn"
            style={{ padding: '10px 22px' }}
            disabled={saving || eligibility.daysRemaining > 0}
          >
            {saving
              ? 'Saving...'
              : eligibility.daysRemaining > 0
                ? `Locked (${eligibility.daysRemaining} days left)`
                : donorProfile
                  ? 'Update Donor Profile'
                  : 'Save Donor Profile'}
          </button>
        </div>
      </form>

      {/* 4. Emergency Donor Matching & Real-Time Response */}
      <div className="ll-card ll-stack-sm">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ color: '#520812', fontSize: '0.92rem' }}>
            <PhoneCall size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Matching Emergency Requests ({matchingRequests.length})
          </strong>
          <span className="ll-muted" style={{ fontSize: '0.74rem' }}>
            Live updates via BloodBee real-time network — no refresh needed.
          </span>
        </div>

        {!donorProfile ? (
          <div className="ll-empty-sm">Complete and save your Donor Profile above to receive matching emergency requests.</div>
        ) : !availableForEmergency ? (
          <div className="ll-empty-sm">Your status is set to <strong>Unavailable</strong>. Toggle to Available to see matching requests.</div>
        ) : matchingRequests.length === 0 ? (
          <div className="ll-empty-sm">No active emergency requests matching {bloodGroup} near {city || 'your area'} right now.</div>
        ) : (
          matchingRequests.map((req) => {
            const myResp = sentResponses[req.id];
            return (
              <div key={req.id} style={{ border: '1px solid #fecaca', borderRadius: 12, padding: '12px 14px', background: '#fffafb' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong style={{ color: '#991b1b' }}>{req.bloodGroup} · {req.unitsRequired} unit(s)</strong> — {req.hospitalName} ({req.city})
                    <div className="ll-muted" style={{ fontSize: '0.74rem' }}>
                      Code: {req.requestCode} · Urgency: {req.emergencyLevel}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={myResp === 'coming' ? 'mp-glossy-btn' : 'll-btn ll-btn-outline'}
                      style={{ fontSize: '0.74rem', padding: '6px 10px' }}
                      disabled={eligibility.daysRemaining > 0 || eligibility.status !== 'Preliminary Eligible'}
                      onClick={() => void handleEmergencyResponse(req.id, 'coming', 'I Am Coming')}
                    >
                      I Am Coming
                    </button>
                    <button
                      type="button"
                      className={myResp === 'contact_me' ? 'mp-glossy-btn' : 'll-btn ll-btn-outline'}
                      style={{ fontSize: '0.74rem', padding: '6px 10px' }}
                      onClick={() => void handleEmergencyResponse(req.id, 'contact_me', 'Contact Me')}
                    >
                      Contact Me
                    </button>
                    <button
                      type="button"
                      className={myResp === 'not_available' ? 'mp-glossy-btn' : 'll-btn ll-btn-outline'}
                      style={{ fontSize: '0.74rem', padding: '6px 10px' }}
                      onClick={() => void handleEmergencyResponse(req.id, 'not_available', 'Unavailable')}
                    >
                      Unavailable
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
        </>
      )}
    </div>
  );
}
