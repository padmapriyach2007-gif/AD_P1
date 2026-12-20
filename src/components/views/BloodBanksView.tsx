import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Droplets,
  HelpCircle,
  Info,
  MapPin,
  Navigation,
  Phone,
  PlusCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance, formatTimestamp } from '../../services/geo';

interface BloodBanksViewProps {
  facilities: BloodFacility[];
  userLocation: Coordinates | null;
  searchLabel: string;
  isLoading: boolean;
  onRefresh: () => void;
  onShowOnMap: (facility: BloodFacility) => void;
  onViewDetails: (facility: BloodFacility) => void;
  onOpenRegisterBank: (facility?: BloodFacility | null) => void;
}

type DirectoryFilter = 'blood_banks' | 'verified' | 'hospitals' | 'all';

export function BloodBanksView({
  facilities,
  userLocation,
  searchLabel,
  isLoading,
  onRefresh,
  onShowOnMap,
  onViewDetails,
  onOpenRegisterBank,
}: BloodBanksViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DirectoryFilter>('blood_banks');

  const bloodBankCount = useMemo(() => facilities.filter((f) => f.kind !== 'hospital').length, [facilities]);
  const verifiedCount = useMemo(() => facilities.filter((f) => f.inventoryState === 'verified').length, [facilities]);
  const hospitalCount = useMemo(() => facilities.filter((f) => f.kind === 'hospital').length, [facilities]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return facilities.filter((item) => {
      if (filter === 'blood_banks' && item.kind === 'hospital') return false;
      if (filter === 'verified' && item.inventoryState !== 'verified') return false;
      if (filter === 'hospitals' && item.kind !== 'hospital') return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.address.toLowerCase().includes(q) ||
        (item.city?.toLowerCase().includes(q) ?? false) ||
        (item.country?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [facilities, filter, query]);

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <div className="page-hero">
          <div>
            <h1 className="page-title">Blood Banks &amp; Medical Facilities</h1>
            <p className="page-subtitle">
              Real facilities around <strong>{searchLabel}</strong> discovered via Google Places API
              (New) and enriched with verified BloodLink AI PostgreSQL inventory.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => onOpenRegisterBank(null)}>
              <PlusCircle size={15} />
              Register Blood Bank
            </button>
            <button type="button" className="btn btn-secondary" onClick={onRefresh} disabled={isLoading}>
              <RefreshCw size={15} className={isLoading ? 'spin' : ''} />
              Refresh
            </button>
          </div>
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
                placeholder="Filter loaded facilities by name, address, city…"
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
                className={`filter-chip ${filter === 'verified' ? 'active' : ''}`}
                onClick={() => setFilter('verified')}
              >
                <CheckCircle2 size={13} />
                Verified ({verifiedCount})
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
              <strong>Verified inventory policy:</strong> Google Places identifies facilities only.
              Unit counts appear exclusively when a registered blood bank publishes verified stock.
            </span>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="card empty-state">
            <div className="empty-icon-circle">
              <Building2 size={24} />
            </div>
            <strong>No facilities loaded for this filter</strong>
            <span style={{ fontSize: '0.84rem', maxWidth: 440 }}>
              Enable GPS or search a city/country on the Map Dashboard (with Google Maps API keys
              configured) to discover nearby hospitals and blood banks worldwide.
            </span>
          </div>
        ) : (
          <div className="facility-grid">
            {filtered.map((item) => {
              const isBlood = item.kind !== 'hospital';
              return (
                <article
                  key={item.id}
                  className="facility-card"
                  style={
                    item.hasCompatibleVerifiedStock
                      ? { borderColor: 'rgba(13, 148, 104, 0.45)', background: '#fbfefd' }
                      : undefined
                  }
                >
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
                      {item.durationText ? ` · ${item.durationText}` : ''}
                    </span>
                    {item.inventoryState === 'verified' ? (
                      <span className="badge-pill success">
                        <CheckCircle2 size={11} /> Verified stock
                      </span>
                    ) : item.inventoryState === 'unavailable' ? (
                      <span className="badge-pill warning">
                        <AlertTriangle size={11} /> Unavailable
                      </span>
                    ) : (
                      <span className="badge-pill neutral">
                        <HelpCircle size={11} /> Not registered
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="fc-title" style={{ fontSize: '1rem' }}>
                      {item.name}
                    </h3>
                    <div className="fc-info-list" style={{ marginTop: 8 }}>
                      <div className="fc-info-row">
                        <MapPin size={14} />
                        <span>{item.address}</span>
                      </div>
                      <div className="fc-info-row">
                        <Phone size={14} />
                        {item.phone ? (
                          <a href={`tel:${item.phone.replace(/[^+\d]/g, '')}`}>{item.phone}</a>
                        ) : (
                          <span style={{ color: 'var(--color-muted)' }}>Phone unavailable</span>
                        )}
                      </div>
                      {item.lastInventoryUpdatedAt && (
                        <div className="fc-info-row">
                          <Clock size={14} />
                          <span>Stock updated {formatTimestamp(item.lastInventoryUpdatedAt)}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ marginTop: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 7 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onShowOnMap(item)}>
                      <MapPin size={13} />
                      Map
                    </button>
                    <a
                      href={buildDirectionsUrl(item.coords, userLocation, item.placeId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      <Navigation size={13} />
                      Route
                    </a>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => onViewDetails(item)}>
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
