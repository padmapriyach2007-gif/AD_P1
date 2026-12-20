import { useState } from 'react';
import {
  CheckCircle2,
  Crosshair,
  Database,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BackendHealth,
  type GeolocationStatus,
  type UserProfile,
} from '../../types/bloodlink';

interface ProfileViewProps {
  profile: UserProfile;
  onSaveProfile: (profile: UserProfile) => void;
  geoStatus: GeolocationStatus;
  backendHealth: BackendHealth | null;
  onRequestLocation: () => void;
  onClearLocalData: () => void;
}

export function ProfileView({
  profile,
  onSaveProfile,
  geoStatus,
  backendHealth,
  onRequestLocation,
  onClearLocalData,
}: ProfileViewProps) {
  const [draft, setDraft] = useState<UserProfile>(profile);
  const browserKeyConfigured = Boolean((import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim());

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveProfile(draft);
  };

  return (
    <div className="page-scroll">
      <div className="page-inner" style={{ maxWidth: 960 }}>
        <div className="page-hero">
          <div>
            <h1 className="page-title">Account, APIs &amp; Security</h1>
            <p className="page-subtitle">
              Manage your profile, search radius, GPS permission, and inspect live integration
              status for Google Maps Platform, Express, PostgreSQL, and Socket.IO.
            </p>
          </div>
        </div>

        {/* Integration Health Panel */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Server size={18} color="#d92332" />
            <h2 className="card-title">Live Platform Health</h2>
          </div>

          <div className="meta-table">
            <div className="meta-cell">
              <div className="meta-cell-label">Google Maps JS (Browser)</div>
              <div className="meta-cell-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {browserKeyConfigured ? (
                  <><CheckCircle2 size={15} color="#0d9468" /> Configured</>
                ) : (
                  <><XCircle size={15} color="#d92332" /> Set VITE_GOOGLE_MAPS_API_KEY</>
                )}
              </div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">Google Places / Routes / Geocode (Server)</div>
              <div className="meta-cell-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {backendHealth?.googleMapsServerKeyConfigured ? (
                  <><CheckCircle2 size={15} color="#0d9468" /> Secret key active</>
                ) : (
                  <><XCircle size={15} color="#d92332" /> Set GOOGLE_MAPS_SERVER_API_KEY</>
                )}
              </div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">PostgreSQL Database</div>
              <div className="meta-cell-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {backendHealth?.database.connected ? (
                  <><CheckCircle2 size={15} color="#0d9468" /> Connected</>
                ) : (
                  <><XCircle size={15} color="#d92332" /> {backendHealth ? 'Not connected' : 'Backend offline'}</>
                )}
              </div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">Socket.IO Real-time</div>
              <div className="meta-cell-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {backendHealth?.socketIo ? (
                  <><CheckCircle2 size={15} color="#0d9468" /> Ready</>
                ) : (
                  <><XCircle size={15} color="#d92332" /> Offline</>
                )}
              </div>
            </div>
          </div>
        </div>

        <form className="card" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <h2 className="card-title">Personal Preferences</h2>

          <div className="form-grid-2">
            <div className="form-field">
              <label className="form-label">Full Name</label>
              <input className="input-field" value={draft.fullName} onChange={(e) => setDraft((prev) => ({ ...prev, fullName: e.target.value }))} />
            </div>
            <div className="form-field">
              <label className="form-label">Email</label>
              <input type="email" className="input-field" value={draft.email} onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))} />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label className="form-label">Phone</label>
              <input type="tel" className="input-field" value={draft.phone} onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))} />
            </div>
            <div className="form-field">
              <label className="form-label">Initial Search Radius</label>
              <select
                className="select-field"
                value={draft.defaultRadiusKm}
                onChange={(e) => setDraft((prev) => ({ ...prev, defaultRadiusKm: Number(e.target.value) }))}
              >
                <option value={5}>5 km (auto-expands to 10/25 km)</option>
                <option value={10}>10 km</option>
                <option value={25}>25 km</option>
                <option value={50}>50 km</option>
                <option value={100}>100 km</option>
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

          <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
            <Save size={15} /> Save Preferences
          </button>
        </form>

        <div className="two-col-layout">
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <Crosshair size={18} color="#d92332" />
              <h2 className="card-title">Browser Geolocation</h2>
            </div>
            <p className="card-subtitle">
              Status: <strong style={{ color: 'var(--color-navy)', textTransform: 'capitalize' }}>{geoStatus}</strong>
            </p>
            <button type="button" className="btn btn-secondary" style={{ alignSelf: 'flex-start' }} onClick={onRequestLocation}>
              <Crosshair size={15} /> Refresh GPS Location
            </button>
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <Database size={18} color="#17243a" />
              <h2 className="card-title">Privacy &amp; Reset</h2>
            </div>
            <p className="card-subtitle">
              Server-side Places/Routes/Geocoding API keys remain secret inside <code>server/.env</code>.
              Google Places responses are cached briefly in memory only, respecting Google Maps Platform storage policies.
            </p>
            <button type="button" className="btn btn-outline" style={{ alignSelf: 'flex-start', color: 'var(--color-primary)' }} onClick={onClearLocalData}>
              <Trash2 size={15} /> Clear Local Preferences
            </button>
          </div>
        </div>

        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShieldCheck size={20} color="#0d9468" style={{ flexShrink: 0 }} />
          <div style={{ fontSize: '0.82rem', color: 'var(--color-slate)', lineHeight: 1.45 }}>
            <strong>Zero fake data guarantee:</strong> Restrict browser keys by HTTP referrer, enable
            Google Cloud billing alerts, and rotate any blood bank secret key if exposed.
          </div>
        </div>
      </div>
    </div>
  );
}
