import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Droplets,
  MapPin,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { BLOOD_GROUPS, type BloodFacility, type BloodGroup } from '../../types/bloodlink';
import type { SavedBloodRequestDraft } from '../../types/platform';
import { getCompatibleDonorGroups } from '../../services/compatibility';

interface BloodRequestDashboardProps {
  draft: SavedBloodRequestDraft;
  facilities: BloodFacility[];
  gpsLabel: string | null;
  onSaveAndMatch: (next: SavedBloodRequestDraft, navigateToMain: boolean) => void;
  onRegisterQuickDonor: (payload: {
    fullName: string;
    bloodGroup: BloodGroup;
    phone: string;
    available: boolean;
    preferredContactMethod: string;
  }) => void;
}

export function BloodRequestDashboard({
  draft,
  facilities,
  gpsLabel,
  onSaveAndMatch,
  onRegisterQuickDonor,
}: BloodRequestDashboardProps) {
  const [activeWorkspace, setActiveWorkspace] = useState<'none' | 'request' | 'donor'>('none');

  // Request Blood form state — initialized from persisted draft
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>(draft.bloodGroup || 'O+');
  const [unitsNeeded, setUnitsNeeded] = useState<number>(draft.unitsNeeded || 2);
  const [urgency, setUrgency] = useState<'Critical' | 'Urgent' | 'Normal'>(
    draft.urgency || 'Critical',
  );
  const [hospitalChoice, setHospitalChoice] = useState<string>(
    draft.hospitalChoice || '(Enter hospital manually)',
  );
  const [hospitalName, setHospitalName] = useState<string>(draft.hospitalName || '');
  const [contactPhone, setContactPhone] = useState<string>(draft.contactPhone || '');
  const [errors, setErrors] = useState<string[]>([]);
  const [matchMessage, setMatchMessage] = useState<string | null>(null);

  // Quick Donor form state
  const [donorName, setDonorName] = useState('');
  const [donorBg, setDonorBg] = useState<BloodGroup>('O+');
  const [donorPhone, setDonorPhone] = useState('');
  const [donorAvail, setDonorAvail] = useState<'Available' | 'Unavailable'>('Available');
  const [contactMethod, setContactMethod] = useState('Phone Call');
  const [donorConsent, setDonorConsent] = useState(false);
  const [donorMsg, setDonorMsg] = useState<string | null>(null);

  const compatibleGroups = useMemo(() => getCompatibleDonorGroups(bloodGroup), [bloodGroup]);

  const validateAndBuild = (): SavedBloodRequestDraft | null => {
    const errs: string[] = [];
    const chosenFacility = facilities.find((f) => f.name === hospitalChoice);
    const resolvedHospital = chosenFacility ? chosenFacility.name : hospitalName.trim();
    const digits = contactPhone.replace(/\D/g, '');

    if (!BLOOD_GROUPS.includes(bloodGroup)) {
      errs.push('Please select a blood group.');
    }
    if (!Number.isFinite(unitsNeeded) || unitsNeeded < 1 || unitsNeeded > 50) {
      errs.push('Units Needed must be between 1 and 50.');
    }
    if (!['Critical', 'Urgent', 'Normal'].includes(urgency)) {
      errs.push('Please select an Emergency Level.');
    }
    if (!resolvedHospital) {
      errs.push('Please select or enter the Patient Hospital / Location.');
    }
    if (digits.length < 6) {
      errs.push('Please enter a valid Contact Number (at least 6 digits).');
    }

    setErrors(errs);
    if (errs.length > 0) return null;

    return {
      bloodGroup,
      unitsNeeded: Math.floor(unitsNeeded),
      urgency,
      hospitalChoice,
      hospitalName: resolvedHospital,
      contactPhone: contactPhone.trim(),
      locationLabel: chosenFacility?.address || gpsLabel || resolvedHospital,
      submitted: true,
      status: 'Matched',
      updatedAt: new Date().toISOString(),
    };
  };

  const handleRunMatch = () => {
    const built = validateAndBuild();
    if (!built) return;
    onSaveAndMatch(built, false);
    setMatchMessage(
      `AI Match ready for ${built.unitsNeeded} unit(s) of ${built.bloodGroup} at ${built.hospitalName}. Click Continue to view the live map and matches.`,
    );
  };

  const handleContinue = () => {
    const built = validateAndBuild();
    if (!built) return;
    onSaveAndMatch(built, true);
  };

  const handleQuickDonorSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!donorName.trim() || donorPhone.replace(/\D/g, '').length < 6) {
      setDonorMsg('Please enter your name and a valid contact number.');
      return;
    }
    if (!donorConsent) {
      setDonorMsg('Please confirm consent before saving your preferences.');
      return;
    }
    onRegisterQuickDonor({
      fullName: donorName.trim(),
      bloodGroup: donorBg,
      phone: donorPhone.trim(),
      available: donorAvail === 'Available',
      preferredContactMethod: contactMethod,
    });
    setDonorMsg('Quick donor profile saved! You can switch to Request Blood or continue.');
  };

  return (
    <div className="ll-qr-stage">
      <div className="ll-qr-stage-inner">
        {activeWorkspace === 'none' ? (
          <>
            <div className="ll-ws-header">
              <div className="ll-bloodbee-brand">
                <span className="ll-bloodbee-title">BLOODBEE</span>
                <p className="ll-bloodbee-tagline">Connecting Donors. Saving Lives.</p>
                <span className="ll-bloodbee-caption">
                  AI-POWERED BLOOD DONATION &amp; EMERGENCY NETWORK
                </span>
              </div>
              <span className="ll-ws-kicker">
                <Sparkles size={13} /> BloodLink AI · Emergency Coordination
              </span>
              <h1>Choose Your Workspace</h1>
              <p>
                Select an emergency blood coordination mode below to request life-saving blood or register as a nearby compatible donor.
              </p>
            </div>

            <div className="ll-ws-grid" role="group" aria-label="Workspace selection">
              <button
                type="button"
                className="ll-ws-card ll-ws-card-request"
                onClick={() => setActiveWorkspace('request')}
              >
                <div className="ll-ws-icon-wrap ll-ws-icon-crimson" aria-hidden="true">
                  <svg viewBox="0 0 64 64" width="44" height="44" fill="none">
                    <path
                      d="M32 7C32 7 14 27.2 14 40.5C14 50.4 22.1 58 32 58C41.9 58 50 50.4 50 40.5C50 27.2 32 7 32 7Z"
                      fill="rgba(255,255,255,0.95)"
                    />
                    <path
                      d="M32 30V48M23 39H41"
                      stroke="#dc2626"
                      strokeWidth="5.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <span className="ll-ws-title">REQUEST BLOOD</span>
                <p className="ll-ws-desc">
                  Submit an emergency blood requirement and discover compatible donors and nearby blood banks.
                </p>
                <span className="ll-ws-cta">
                  ENTER WORKSPACE <ArrowRight size={17} className="ll-ws-arrow" />
                </span>
              </button>

              <button
                type="button"
                className="ll-ws-card ll-ws-card-donor"
                onClick={() => setActiveWorkspace('donor')}
              >
                <div className="ll-ws-icon-wrap ll-ws-icon-rose" aria-hidden="true">
                  <svg viewBox="0 0 64 64" width="46" height="46" fill="none">
                    <circle cx="24" cy="20" r="8" fill="#ffffff" />
                    <path
                      d="M10 47.5C10 37.5 16.5 30.8 24 30.8C30.4 30.8 35.8 35 37.4 41.2C36 43 35.2 45.2 35.2 47.6V49.2H13.4C11.5 49.2 10 48.5 10 47.5Z"
                      fill="#ffffff"
                    />
                    <path
                      d="M24 44.2C24 44.2 19.3 41.1 19.3 38C19.3 36.4 20.6 35.2 22.1 35.2C23 35.2 23.6 35.6 24 36.2C24.4 35.6 25 35.2 25.9 35.2C27.4 35.2 28.7 36.4 28.7 38C28.7 41.1 24 44.2 24 44.2Z"
                      fill="#e11d48"
                    />
                    <path
                      d="M45.5 22.5C45.5 22.5 36.5 33.8 36.5 40.1C36.5 45.2 40.5 49.2 45.5 49.2C50.5 49.2 54.5 45.2 54.5 40.1C54.5 33.8 45.5 22.5 45.5 22.5Z"
                      fill="rgba(255,255,255,0.96)"
                    />
                    <path
                      d="M45.5 35.4V43.6M41.4 39.5H49.6"
                      stroke="#be123c"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <span className="ll-ws-title">QUICK DONOR</span>
                <p className="ll-ws-desc">
                  Register as a blood donor and help patients find compatible blood donors nearby.
                </p>
                <span className="ll-ws-cta ll-ws-cta-rose">
                  ENTER WORKSPACE <ArrowRight size={17} className="ll-ws-arrow" />
                </span>
              </button>
            </div>
          </>
        ) : (
          <div className="ll-ws-form-wrap">
            <div className="ll-ws-topbar">
              <button
                type="button"
                className="ll-ws-back-btn"
                onClick={() => setActiveWorkspace('none')}
              >
                <ArrowLeft size={16} /> Back to Workspaces
              </button>
              <span className="ll-ws-active-pill">
                {activeWorkspace === 'request' ? 'REQUEST BLOOD WORKSPACE' : 'QUICK DONOR WORKSPACE'}
              </span>
            </div>

            <div className="ll-card ll-req-shell">
              {activeWorkspace === 'request' ? (
          <div className="ll-stack-sm">
            <div>
              <div className="ll-field-label">Required Blood Group *</div>
              <div className="ll-bg-select-grid" role="group" aria-label="Select blood group">
                {BLOOD_GROUPS.map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    className={`ll-bg-card ${bloodGroup === bg ? 'active' : ''}`}
                    onClick={() => setBloodGroup(bg)}
                  >
                    <Droplets size={15} />
                    <span>{bg}</span>
                  </button>
                ))}
              </div>
              <p className="ll-muted" style={{ marginTop: 6, fontSize: '0.8rem' }}>
                Compatible donor groups: <strong>{compatibleGroups.join(', ')}</strong>
              </p>
            </div>

            <div className="ll-gps-pill">
              <MapPin size={14} />
              <span>
                {gpsLabel
                  ? `GPS ready: ${gpsLabel}`
                  : 'GPS optional — enter the hospital name or area below to locate automatically.'}
              </span>
            </div>

            {errors.length > 0 && (
              <div className="ll-validation-box" role="alert">
                {errors.map((err) => (
                  <div key={err}>• {err}</div>
                ))}
              </div>
            )}

            {matchMessage && <div className="ll-alert-ok">{matchMessage}</div>}

            <div className="ll-form-grid">
              <label className="ll-field">
                <span>Units Needed *</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  className="ll-input"
                  value={unitsNeeded}
                  onChange={(e) => setUnitsNeeded(Number(e.target.value) || 0)}
                />
              </label>

              <label className="ll-field">
                <span>Emergency Level *</span>
                <select
                  className="ll-input"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as 'Critical' | 'Urgent' | 'Normal')}
                >
                  <option value="Critical">Critical</option>
                  <option value="Urgent">Urgent</option>
                  <option value="Normal">Normal</option>
                </select>
              </label>

              <label className="ll-field">
                <span>Contact Number *</span>
                <input
                  type="tel"
                  className="ll-input"
                  placeholder="+91 / +1 / +44 ..."
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                />
              </label>
            </div>

            <div className="ll-split-2">
              <label className="ll-field">
                <span>Patient Hospital / Location</span>
                <select
                  className="ll-input"
                  value={hospitalChoice}
                  onChange={(e) => {
                    setHospitalChoice(e.target.value);
                    if (e.target.value !== '(Enter hospital manually)') {
                      setHospitalName(e.target.value);
                    }
                  }}
                >
                  <option value="(Enter hospital manually)">(Enter hospital manually)</option>
                  {facilities.slice(0, 25).map((f) => (
                    <option key={f.id} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="ll-field">
                <span>Or Hospital Name / Area *</span>
                <input
                  type="text"
                  className="ll-input"
                  placeholder="e.g. City General Hospital"
                  value={hospitalName}
                  onChange={(e) => {
                    setHospitalName(e.target.value);
                    setHospitalChoice('(Enter hospital manually)');
                  }}
                />
              </label>
            </div>

            <div className="ll-req-actions">
              <button type="button" className="ll-btn ll-btn-outline" onClick={handleRunMatch}>
                🚨 Request Blood &amp; Run AI Match
              </button>
              <button
                type="button"
                className="ll-btn ll-btn-continue"
                onClick={handleContinue}
              >
                Continue to Main Dashboard
                <ArrowRight size={17} />
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleQuickDonorSubmit} className="ll-stack-sm">
            <p className="ll-muted" style={{ fontSize: '0.8rem' }}>
              <ShieldCheck size={14} style={{ verticalAlign: '-2px' }} /> Minimal donor details only — no full address, date of birth, or government ID required.
            </p>
            <div className="ll-bg-select-grid">
              {BLOOD_GROUPS.map((bg) => (
                <button
                  key={bg}
                  type="button"
                  className={`ll-bg-card ${donorBg === bg ? 'active' : ''}`}
                  onClick={() => setDonorBg(bg)}
                >
                  <Droplets size={15} />
                  <span>{bg}</span>
                </button>
              ))}
            </div>
            <div className="ll-form-grid">
              <label className="ll-field">
                <span>Donor Name *</span>
                <input className="ll-input" value={donorName} onChange={(e) => setDonorName(e.target.value)} placeholder="First name or initials" />
              </label>
              <label className="ll-field">
                <span>Contact Number *</span>
                <input className="ll-input" value={donorPhone} onChange={(e) => setDonorPhone(e.target.value)} placeholder="+91 / +1 / +44 ..." />
              </label>
              <label className="ll-field">
                <span>Availability Status</span>
                <select className="ll-input" value={donorAvail} onChange={(e) => setDonorAvail(e.target.value as 'Available' | 'Unavailable')}>
                  <option value="Available">Available</option>
                  <option value="Unavailable">Unavailable</option>
                </select>
              </label>
            </div>
            <label className="ll-field">
              <span>Preferred Contact Method</span>
              <select className="ll-input" value={contactMethod} onChange={(e) => setContactMethod(e.target.value)}>
                <option value="Phone Call">Phone Call</option>
                <option value="SMS">SMS</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Email">Email</option>
              </select>
            </label>
            <label className="ll-check-inline">
              <input type="checkbox" checked={donorConsent} onChange={(e) => setDonorConsent(e.target.checked)} />
              I consent to share my contact preference &amp; approximate location for matching emergency requests.
            </label>
            {donorMsg && <div className="ll-alert-ok">{donorMsg}</div>}
            <div className="ll-req-actions">
              <button type="submit" className="ll-btn ll-btn-primary">Register as Quick Donor</button>
              <button type="button" className="ll-btn ll-btn-outline" onClick={() => setActiveWorkspace('request')}>
                Switch to Request Blood
              </button>
            </div>
          </form>
        )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
