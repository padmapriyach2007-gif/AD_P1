import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  Droplets,
  Info,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance } from '../../services/geo';

interface BloodBanksViewProps {
  facilities: BloodFacility[];
  userLocation: Coordinates | null;
  searchLabel: string;
  isLoading: boolean;
  onRefresh: () => void;
  onShowOnMap: (facility: BloodFacility) => void;
  onViewDetails: (facility: BloodFacility) => void;
}

type DirectoryFilter = 'all' | 'blood_banks' | 'hospitals' | 'with_phone';

export function BloodBanksView({
  facilities,
  userLocation,
  searchLabel,
  isLoading,
  onRefresh,
  onShowOnMap,
  onViewDetails,
}: BloodBanksViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DirectoryFilter>('blood_banks');

  const bloodBankCount = useMemo(
    () => facilities.filter((f) => f.kind !== 'hospital').length,
    [facilities],
  );
  const hospitalCount = useMemo(
    () => facilities.filter((f) => f.kind === 'hospital').length,
    [facilities],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return facilities.filter((item) => {
      if (filter === 'blood_banks' && item.kind === 'hospital') return false;
      if (filter === 'hospitals' && item.kind !== 'hospital') return false;
      if (filter === 'with_phone' && !item.phone) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.address?.toLowerCase().includes(q) ?? false) ||
        (item.city?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [facilities, filter, query]);

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-hero">
          <div>
            <h1 className="page-title">Blood Banks &amp; Hospitals</h1>
            <p className="page-subtitle">
              Real-world facilities near <strong>{searchLabel}</strong> sourced live from
              OpenStreetMap. Always call ahead to confirm current blood group availability.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRefresh}
            disabled={isLoading}
          >
            <RefreshCw size={15} className={isLoading ? 'spin' : ''} />
            Refresh Live Data
          </button>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="toolbar-row">
            <div style={{ position: 'relative', flex: '1 1 260px' }}>
              <Search
                size={16}
                color="#7f8ea3"
                style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                className="input-field"
                style={{ paddingLeft: 36 }}
                placeholder="Filter by name, street, or neighborhood…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="filter-strip" style={{ paddingBottom: 0 }}>
              <button
                type="button"
                className={`filter-chip ${filter === 'blood_banks' ? 'active' : ''}`}
                onClick={() => setFilter('blood_banks')}
              >
                <Droplets size={13} />
                Blood Banks ({bloodBankCount})
              </button>
              <button
                type="button"
                className={`filter-chip ${filter === 'hospitals' ? 'active' : ''}`}
                onClick={() => setFilter('hospitals')}
              >
                <Building2 size={13} />
                Hospitals ({hospitalCount})
              </button>
              <button
                type="button"
                className={`filter-chip ${filter === 'with_phone' ? 'active' : ''}`}
                onClick={() => setFilter('with_phone')}
              >
                <Phone size={13} />
                With Phone
              </button>
              <button
                type="button"
                className={`filter-chip ${filter === 'all' ? 'active' : ''}`}
                onClick={() => setFilter('all')}
              >
                All ({facilities.length})
              </button>
            </div>
          </div>

          <div className="disclaimer-banner">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong>No fabricated stock data:</strong> BloodLink AI displays{' '}
              <em>unverified</em> inventory badges until a facility connects a live verified
              inventory feed.
            </span>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="card empty-state">
            <div className="empty-icon-circle">
              <Building2 size={24} />
            </div>
            <strong>No matching facilities found</strong>
            <span style={{ fontSize: '0.84rem', maxWidth: 420 }}>
              Try switching to &ldquo;All&rdquo;, clearing the search filter, or increasing your
              search radius on the Map Dashboard.
            </span>
          </div>
        ) : (
          <div className="facility-grid">
            {filtered.map((item) => {
              const isBlood = item.kind !== 'hospital';
              return (
                <article key={item.id} className="facility-card">
                  <div className="fc-badge-row" style={{ marginBottom: 0 }}>
                    <span className={`badge-pill ${isBlood ? 'blood' : 'hospital'}`}>
                      {item.kind === 'blood_bank'
                        ? 'Blood Bank'
                        : item.kind === 'donation_center'
                          ? 'Donation Center'
                          : 'Hospital'}
                    </span>
                    <span className="badge-pill distance">
                      {formatDistance(item.distanceKm)}
                    </span>
                    <span className="badge-pill warning">Unverified stock</span>
                  </div>

                  <div>
                    <h3 className="fc-title" style={{ fontSize: '1rem' }}>
                      {item.name}
                    </h3>
                    <div className="fc-info-list" style={{ marginTop: 8 }}>
                      <div className="fc-info-row">
                        <MapPin size={14} />
                        <span>{item.address || 'Address not tagged in OpenStreetMap'}</span>
                      </div>
                      <div className="fc-info-row">
                        <Phone size={14} />
                        {item.phone ? (
                          <a href={`tel:${item.phone.replace(/[^+\d]/g, '')}`}>{item.phone}</a>
                        ) : (
                          <span style={{ color: 'var(--color-muted)' }}>Phone unavailable</span>
                        )}
                      </div>
                      {item.openingHours && (
                        <div className="fc-info-row">
                          <Clock size={14} />
                          <span>{item.openingHours}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div
                    style={{
                      marginTop: 'auto',
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr 1fr',
                      gap: 7,
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onShowOnMap(item)}
                    >
                      <MapPin size={13} />
                      Map
                    </button>
                    <a
                      href={buildDirectionsUrl(item.coords, userLocation)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      <Navigation size={13} />
                      Route
                    </a>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => onViewDetails(item)}
                    >
                      <Info size={13} />
                      Info
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
