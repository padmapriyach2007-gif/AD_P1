import { useState } from 'react';
import {
  Crosshair,
  Database,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  BLOOD_GROUPS,
  type GeolocationStatus,
  type UserProfile,
} from '../../types/bloodlink';

interface ProfileViewProps {
  profile: UserProfile;
  onSaveProfile: (profile: UserProfile) => void;
  geoStatus: GeolocationStatus;
  onRequestLocation: () => void;
  onClearLocalData: () => void;
}

export function ProfileView({
  profile,
  onSaveProfile,
  geoStatus,
  onRequestLocation,
  onClearLocalData,
}: ProfileViewProps) {
  const [draft, setDraft] = useState<UserProfile>(profile);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveProfile(draft);
  };

  return (
    <div className="page-scroll">
      <div className="page-inner" style={{ maxWidth: 920 }}>
        <div className="page-hero">
          <div>
            <h1 className="page-title">Account &amp; Preferences</h1>
            <p className="page-subtitle">
              Manage your personal profile, default map radius, location permission, and local
              privacy controls.
            </p>
          </div>
        </div>

        <form className="card" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="card-title">Personal Details</h2>

          <div className="form-grid-2">
            <div className="form-field">
              <label className="form-label" htmlFor="prof-name">
                Full Name
              </label>
              <input
                id="prof-name"
                className="input-field"
                value={draft.fullName}
                onChange={(e) => setDraft((prev) => ({ ...prev, fullName: e.target.value }))}
                placeholder="Your name"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="prof-email">
                Email
              </label>
              <input
                id="prof-email"
                type="email"
                className="input-field"
                value={draft.email}
                onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))}
                placeholder="you@example.com"
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label className="form-label" htmlFor="prof-phone">
                Phone Number
              </label>
              <input
                id="prof-phone"
                type="tel"
                className="input-field"
                value={draft.phone}
                onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
                placeholder="+91 98765 43210"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="prof-radius">
                Default Map Search Radius
              </label>
              <select
                id="prof-radius"
                className="select-field"
                value={draft.defaultRadiusKm}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, defaultRadiusKm: Number(e.target.value) }))
                }
              >
                <option value={5}>5 km</option>
                <option value={10}>10 km</option>
                <option value={15}>15 km</option>
                <option value={25}>25 km</option>
              </select>
            </div>
          </div>

          <div className="form-field">
            <label className="form-label">Preferred Blood Group</label>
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

          <label className="check-row">
            <input
              type="checkbox"
              checked={draft.emergencyAlerts}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, emergencyAlerts: e.target.checked }))
              }
            />
            <span>Show emergency request notifications in the top bar</span>
          </label>

          <label className="check-row">
            <input
              type="checkbox"
              checked={draft.donationReminders}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, donationReminders: e.target.checked }))
              }
            />
            <span>Enable donation eligibility reminders</span>
          </label>

          <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
            <Save size={15} />
            Save Preferences
          </button>
        </form>

        <div className="two-col-layout">
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <Crosshair size={18} color="#d92332" />
              <h2 className="card-title">Location Permission</h2>
            </div>
            <p className="card-subtitle">
              Current status:{' '}
              <strong style={{ color: 'var(--color-navy)', textTransform: 'capitalize' }}>
                {geoStatus}
              </strong>
            </p>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ alignSelf: 'flex-start' }}
              onClick={onRequestLocation}
            >
              <Crosshair size={15} />
              Request / Refresh GPS Location
            </button>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <Database size={18} color="#17243a" />
              <h2 className="card-title">Data Sources &amp; Privacy</h2>
            </div>
            <p className="card-subtitle" style={{ lineHeight: 1.5 }}>
              Real facility pins and addresses are queried live from{' '}
              <strong>OpenStreetMap Overpass API</strong> and <strong>Nominatim</strong>. Donor
              profiles, emergency requests, and donation logs are stored solely in your local
              browser storage.
            </p>
            <button
              type="button"
              className="btn btn-outline"
              style={{ alignSelf: 'flex-start', color: 'var(--color-primary)' }}
              onClick={onClearLocalData}
            >
              <Trash2 size={15} />
              Clear Local App Data
            </button>
          </div>
        </div>

        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShieldCheck size={20} color="#0d9468" style={{ flexShrink: 0 }} />
          <div style={{ fontSize: '0.82rem', color: 'var(--color-slate)', lineHeight: 1.45 }}>
            <strong>Zero fake inventory guarantee:</strong> BloodLink AI never generates fictional
            blood banks, fake phone numbers, or simulated unit counts. Always confirm stock
            directly with the blood bank before traveling.
          </div>
        </div>
      </div>
    </div>
  );
}
