import { useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Droplets,
  Heart,
  MapPin,
  Navigation,
  Plus,
  ShieldCheck,
  Siren,
  Trash2,
} from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BloodFacility,
  type Coordinates,
  type DonationRecord,
  type DonorProfile,
  type EmergencyRequest,
} from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance } from '../../services/geo';

interface DonorDashboardViewProps {
  donorProfile: DonorProfile;
  onSaveDonor: (profile: DonorProfile) => void;
  donations: DonationRecord[];
  onAddDonation: (record: Omit<DonationRecord, 'id'>) => void;
  onDeleteDonation: (id: string) => void;
  facilities: BloodFacility[];
  userLocation: Coordinates | null;
  requests: EmergencyRequest[];
  onShowOnMap: (facility: BloodFacility) => void;
}

const WHOLE_BLOOD_INTERVAL_DAYS = 90;

export function DonorDashboardView({
  donorProfile,
  onSaveDonor,
  donations,
  onAddDonation,
  onDeleteDonation,
  facilities,
  userLocation,
  requests,
  onShowOnMap,
}: DonorDashboardViewProps) {
  const [draft, setDraft] = useState<DonorProfile>(donorProfile);
  const [logDate, setLogDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [logLocation, setLogLocation] = useState('');
  const [logNotes, setLogNotes] = useState('');

  // Quick interactive eligibility screening
  const [healthyToday, setHealthyToday] = useState(true);
  const [noRecentTattoo, setNoRecentTattoo] = useState(true);
  const [noFever, setNoFever] = useState(true);

  const nearbyCenters = useMemo(
    () => facilities.filter((f) => f.kind !== 'hospital').slice(0, 5),
    [facilities],
  );

  const matchingRequests = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.status === 'Active' &&
          (r.bloodGroup === draft.bloodGroup || draft.bloodGroup === 'O-'),
      ),
    [draft.bloodGroup, requests],
  );

  const lastDateStr = useMemo(() => {
    const sortedDates = donations.map((d) => d.date).filter(Boolean).sort();
    if (sortedDates.length > 0) return sortedDates[sortedDates.length - 1];
    return donorProfile.lastDonationDate || '';
  }, [donations, donorProfile.lastDonationDate]);

  const cooldownInfo = useMemo(() => {
    if (!lastDateStr) {
      return { eligibleNow: true, daysRemaining: 0, nextDate: null as string | null };
    }
    const last = new Date(lastDateStr);
    if (Number.isNaN(last.getTime())) {
      return { eligibleNow: true, daysRemaining: 0, nextDate: null as string | null };
    }
    const next = new Date(last.getTime() + WHOLE_BLOOD_INTERVAL_DAYS * 86400000);
    const diffDays = Math.ceil((next.getTime() - Date.now()) / 86400000);
    return {
      eligibleNow: diffDays <= 0,
      daysRemaining: Math.max(0, diffDays),
      nextDate: next.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
    };
  }, [lastDateStr]);

  const ageOk = draft.age === '' ? false : draft.age >= 18 && draft.age <= 65;
  const weightOk = draft.weightKg === '' ? false : draft.weightKg >= 50;
  const screeningReady = ageOk && weightOk && healthyToday && noRecentTattoo && noFever && cooldownInfo.eligibleNow;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveDonor({
      ...draft,
      isRegistered: true,
      registeredAt: donorProfile.registeredAt || new Date().toISOString(),
    });
  };

  const handleAddLog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!logDate) return;
    onAddDonation({
      date: logDate,
      locationName: logLocation.trim() || 'Blood Donation Center',
      notes: logNotes.trim(),
    });
    setLogLocation('');
    setLogNotes('');
  };

  return (
    <div className="page-scroll">
      <div className="page-inner">
        {/* Hero Banner */}
        <section className="donor-hero">
          <div style={{ position: 'relative', zIndex: 1 }}>
            <span
              className="badge-pill"
              style={{ background: 'rgba(255,255,255,0.16)', color: '#fff' }}
            >
              <Heart size={12} fill="#ff6b78" color="#ff6b78" />
              Donor Command Center
            </span>
            <h1>
              {donorProfile.isRegistered
                ? `Welcome back, ${donorProfile.fullName || 'Donor'}`
                : 'Become a Verified BloodLink Donor'}
            </h1>
            <p>
              Track your donation eligibility, log past whole-blood donations, view real nearby
              blood banks, and respond to matching active emergency requests.
            </p>
          </div>

          <div className="donor-card-badge">
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div className="donor-big-group">{donorProfile.bloodGroup}</div>
              <div>
                <div style={{ fontSize: '0.72rem', opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
                  Donor Status
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem', fontWeight: 800 }}>
                  {donorProfile.isRegistered
                    ? donorProfile.availableForEmergency
                      ? 'Active & Available'
                      : 'Registered (Paused)'
                    : 'Not Yet Registered'}
                </div>
                <div style={{ fontSize: '0.78rem', opacity: 0.82, marginTop: 2 }}>
                  {cooldownInfo.eligibleNow
                    ? 'Ready for next donation check'
                    : `Recovery: ${cooldownInfo.daysRemaining} days left`}
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
                paddingTop: 10,
                borderTop: '1px solid rgba(255,255,255,0.16)',
                fontSize: '0.8rem',
              }}
            >
              <div>
                <div style={{ opacity: 0.7, fontSize: '0.7rem' }}>Logged Donations</div>
                <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{donations.length}</div>
              </div>
              <div>
                <div style={{ opacity: 0.7, fontSize: '0.7rem' }}>Matching Requests</div>
                <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{matchingRequests.length}</div>
              </div>
            </div>
          </div>
        </section>

        <div className="two-col-layout">
          {/* Left: Donor Profile Registration */}
          <form className="card" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <h2 className="card-title">Donor Profile &amp; Availability</h2>
              <p className="card-subtitle">
                Stored locally in your browser. BloodLink AI does not share your phone without a
                connected backend network.
              </p>
            </div>

            <div className="form-field">
              <label className="form-label">Your Blood Group</label>
              <div className="blood-group-grid">
                {BLOOD_GROUPS.map((group) => (
                  <button
                    key={group}
                    type="button"
                    className={`blood-tile-btn ${draft.bloodGroup === group ? 'active' : ''}`}
                    onClick={() => setDraft((prev) => ({ ...prev, bloodGroup: group }))}
                  >
                    {group}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="donor-name">
                  Full Name
                </label>
                <input
                  id="donor-name"
                  className="input-field"
                  placeholder="Enter your name"
                  value={draft.fullName}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fullName: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="donor-phone">
                  Phone Number
                </label>
                <input
                  id="donor-phone"
                  className="input-field"
                  type="tel"
                  placeholder="+91 98765 43210"
                  value={draft.phone}
                  onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="donor-city">
                  City / Area
                </label>
                <input
                  id="donor-city"
                  className="input-field"
                  placeholder="e.g. Bengaluru"
                  value={draft.city}
                  onChange={(e) => setDraft((prev) => ({ ...prev, city: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="donor-last-date">
                  Last Donation Date
                </label>
                <input
                  id="donor-last-date"
                  className="input-field"
                  type="date"
                  value={draft.lastDonationDate}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, lastDonationDate: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="form-field">
                <label className="form-label" htmlFor="donor-age">
                  Age (years)
                </label>
                <input
                  id="donor-age"
                  className="input-field"
                  type="number"
                  min={16}
                  max={80}
                  placeholder="18–65"
                  value={draft.age}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      age: e.target.value === '' ? '' : Number(e.target.value),
                    }))
                  }
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="donor-weight">
                  Weight (kg)
                </label>
                <input
                  id="donor-weight"
                  className="input-field"
                  type="number"
                  min={30}
                  max={200}
                  placeholder="Minimum 50 kg"
                  value={draft.weightKg}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      weightKg: e.target.value === '' ? '' : Number(e.target.value),
                    }))
                  }
                />
              </div>
            </div>

            <label className="check-row">
              <input
                type="checkbox"
                checked={draft.availableForEmergency}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, availableForEmergency: e.target.checked }))
                }
              />
              <span>Mark me as available for emergency donor matching</span>
            </label>

            <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
              <ShieldCheck size={16} />
              {donorProfile.isRegistered ? 'Update Donor Profile' : 'Save & Register as Donor'}
            </button>
          </form>

          {/* Right: Eligibility Checker + Matching Requests */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 className="card-title">Quick Eligibility Check</h2>
              <p className="card-subtitle">
                General whole-blood self-check (90-day standard interval). Final approval is made
                by the blood bank clinician.
              </p>

              <label className="check-row">
                <input
                  type="checkbox"
                  checked={healthyToday}
                  onChange={(e) => setHealthyToday(e.target.checked)}
                />
                <span>Feeling healthy and well-rested today</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={noFever}
                  onChange={(e) => setNoFever(e.target.checked)}
                />
                <span>No fever, cold, or antibiotics in past 14 days</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={noRecentTattoo}
                  onChange={(e) => setNoRecentTattoo(e.target.checked)}
                />
                <span>No tattoo, piercing, or major surgery in past 6 months</span>
              </label>

              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: screeningReady ? 'var(--color-success-soft)' : 'var(--color-warning-soft)',
                  color: screeningReady ? 'var(--color-success)' : '#8a5506',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {screeningReady ? <CheckCircle2 size={18} /> : <CalendarCheck size={18} />}
                <span>
                  {screeningReady
                    ? 'You appear ready to donate! Check nearby centers below.'
                    : !ageOk || !weightOk
                      ? 'Enter age (18–65) and weight (≥50 kg) in your profile to complete check.'
                      : !cooldownInfo.eligibleNow
                        ? `Eligible again around ${cooldownInfo.nextDate} (${cooldownInfo.daysRemaining} days remaining).`
                        : 'Hold off on donating until all screening checks are clear.'}
                </span>
              </div>
            </div>

            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 className="card-title">Matching Emergency Requests</h2>
                <span className="badge-pill blood">{draft.bloodGroup}</span>
              </div>

              {matchingRequests.length === 0 ? (
                <div style={{ fontSize: '0.83rem', color: 'var(--color-muted)', padding: '8px 0' }}>
                  No active local requests matching <strong>{draft.bloodGroup}</strong> right now.
                </div>
              ) : (
                matchingRequests.map((req) => (
                  <div
                    key={req.id}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--color-surface)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <div className="fc-badge-row" style={{ marginBottom: 4 }}>
                      <span className="badge-pill blood">
                        <Siren size={11} />
                        {req.bloodGroup} · {req.unitsNeeded} unit{req.unitsNeeded > 1 ? 's' : ''}
                      </span>
                      <span className="badge-pill warning">{req.urgency}</span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>{req.hospitalName}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--color-slate)' }}>
                      {req.patientName} · {req.contactPhone}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Bottom Row: Nearby Real Donation Centers + Donation Log */}
        <div className="two-col-layout">
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 className="card-title">Nearby Blood Banks to Donate</h2>
            <p className="card-subtitle">Real locations loaded from your active map area.</p>
            {nearbyCenters.length === 0 ? (
              <div style={{ fontSize: '0.84rem', color: 'var(--color-muted)', padding: '12px 0' }}>
                No blood banks loaded yet. Visit the Map Dashboard to search your city.
              </div>
            ) : (
              nearbyCenters.map((center) => (
                <div
                  key={center.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '11px 12px',
                    borderRadius: 12,
                    background: 'var(--color-surface)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <span className="stat-icon red" style={{ width: 34, height: 34 }}>
                      <Droplets size={16} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.86rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {center.name}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--color-slate)' }}>
                        {formatDistance(center.distanceKm)} away
                        {center.phone ? ` · ${center.phone}` : ''}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onShowOnMap(center)}
                    >
                      <MapPin size={13} />
                      Map
                    </button>
                    <a
                      href={buildDirectionsUrl(center.coords, userLocation)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      <Navigation size={13} />
                      Go
                    </a>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 className="card-title">Personal Donation Log</h2>
            <form onSubmit={handleAddLog} style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div className="form-grid-2">
                <input
                  type="date"
                  className="input-field"
                  value={logDate}
                  onChange={(e) => setLogDate(e.target.value)}
                  required
                />
                <input
                  type="text"
                  className="input-field"
                  placeholder="Blood bank / camp name"
                  value={logLocation}
                  onChange={(e) => setLogLocation(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Optional notes (e.g. Whole blood 450 ml)"
                  value={logNotes}
                  onChange={(e) => setLogNotes(e.target.value)}
                />
                <button type="submit" className="btn btn-navy" style={{ flexShrink: 0 }}>
                  <Plus size={15} />
                  Log
                </button>
              </div>
            </form>

            {donations.length === 0 ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--color-muted)', padding: '6px 0' }}>
                No donations logged yet. Adding a record automatically calculates your next safe
                eligibility date.
              </div>
            ) : (
              donations.map((rec) => (
                <div
                  key={rec.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    border: '1px solid var(--color-border)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>{rec.locationName}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--color-slate)' }}>
                      {new Date(rec.date).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                      {rec.notes ? ` · ${rec.notes}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="fc-close-btn"
                    onClick={() => onDeleteDonation(rec.id)}
                    aria-label="Delete donation record"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
