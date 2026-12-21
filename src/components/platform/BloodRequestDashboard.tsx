import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Droplets,
  HeartHandshake,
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
  const [activeTab, setActiveTab] = useState<'request' | 'donor'>('request');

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
    <div className="ll-page ll-req-entry">
      <div className="ll-req-hero">
        <div>
          <span className="ll-req-kicker">
            <Sparkles size={13} /> BloodLink AI · Emergency Intake
          </span>
          <h2>AI Blood Request &amp; Donor Matching Dashboard</h2>
          <p className="ll-muted">
            Enter the essential blood requirement details first so the Main Dashboard opens directly with compatible matches and live map guidance.
          </p>
        </div>
      </div>

      <div className="ll-card ll-req-shell">
        <div className="ll-tab-row" role="tablist" aria-label="Blood intake mode">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'request'}
            className={`ll-tab-btn ${activeTab === 'request' ? 'active' : ''}`}
            onClick={() => setActiveTab('request')}
          >
            🚨 Request Blood
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'donor'}
            className={`ll-tab-btn ${activeTab === 'donor' ? 'active' : ''}`}
            onClick={() => setActiveTab('donor')}
          >
            <HeartHandshake size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            Quick Donor
          </button>
        </div>

        {activeTab === 'request' ? (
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
              <button type="button" className="ll-btn ll-btn-outline" onClick={() => setActiveTab('request')}>
                Back to Request Blood
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
