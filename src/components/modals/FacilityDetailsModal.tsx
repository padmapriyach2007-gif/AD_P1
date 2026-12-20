import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  HelpCircle,
  Navigation,
  Phone,
  ShieldCheck,
  Siren,
  X,
} from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import {
  buildDirectionsUrl,
  formatCoords,
  formatDistance,
  formatTimestamp,
} from '../../services/geo';

interface FacilityDetailsModalProps {
  facility: BloodFacility | null;
  userLocation: Coordinates | null;
  onClose: () => void;
  onRequestHere: (facility: BloodFacility) => void;
  onRegisterBank: (facility: BloodFacility) => void;
  onCopySuccess: (message: string) => void;
}

export function FacilityDetailsModal({
  facility,
  userLocation,
  onClose,
  onRequestHere,
  onRegisterBank,
  onCopySuccess,
}: FacilityDetailsModalProps) {
  if (!facility) return null;

  const isBlood = facility.kind !== 'hospital';
  const kindLabel =
    facility.kind === 'blood_bank'
      ? 'Blood Bank'
      : facility.kind === 'donation_center'
        ? 'Donation Center'
        : 'Hospital';

  const handleCopyCoords = async () => {
    try {
      await navigator.clipboard.writeText(formatCoords(facility.coords));
      onCopySuccess('Coordinates copied to clipboard');
    } catch {
      onCopySuccess('Could not access clipboard');
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="fc-badge-row">
              <span className={`badge-pill ${isBlood ? 'blood' : 'hospital'}`}>
                {kindLabel}
              </span>
              <span className="badge-pill distance">
                {formatDistance(facility.distanceKm)}
                {facility.distanceSource === 'routes_api' ? ' driving' : ' straight-line'}
              </span>
              {facility.durationText && (
                <span className="badge-pill neutral">{facility.durationText}</span>
              )}
              {facility.inventoryState === 'verified' ? (
                <span className="badge-pill success">
                  <CheckCircle2 size={11} /> Verified stock
                </span>
              ) : facility.inventoryState === 'unavailable' ? (
                <span className="badge-pill warning">
                  <AlertTriangle size={11} /> Inventory unavailable
                </span>
              ) : (
                <span className="badge-pill neutral">
                  <HelpCircle size={11} /> Not yet registered
                </span>
              )}
            </div>
            <h2 className="modal-title">{facility.name}</h2>
          </div>
          <button type="button" className="fc-close-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="meta-table">
            <div className="meta-cell" style={{ gridColumn: '1 / -1' }}>
              <div className="meta-cell-label">Address</div>
              <div className="meta-cell-val">{facility.address}</div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">Phone</div>
              <div className="meta-cell-val">
                {facility.phone ? (
                  <a
                    href={`tel:${facility.phone.replace(/[^+\d]/g, '')}`}
                    style={{ color: 'var(--color-hospital)', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  >
                    <Phone size={13} />
                    {facility.phone}
                  </a>
                ) : (
                  <span style={{ color: 'var(--color-muted)' }}>Unavailable</span>
                )}
              </div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">Coordinates</div>
              <div className="meta-cell-val" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span>{formatCoords(facility.coords)}</span>
                <button
                  type="button"
                  className="fc-close-btn"
                  style={{ width: 26, height: 26 }}
                  onClick={handleCopyCoords}
                  aria-label="Copy coordinates"
                >
                  <Copy size={12} />
                </button>
              </div>
            </div>
          </div>

          {facility.inventoryState === 'verified' && facility.inventory.length > 0 && (
            <div className="fc-stock-box" style={{ marginTop: 0 }}>
              <div className="fc-stock-title">
                <span>Verified BloodLink Inventory</span>
                <span style={{ fontSize: '0.7rem', color: 'var(--color-muted)' }}>
                  Updated {formatTimestamp(facility.lastInventoryUpdatedAt)}
                </span>
              </div>
              <div className="blood-group-grid" style={{ marginTop: 8 }}>
                {facility.inventory.map((rec) => (
                  <div
                    key={rec.bloodGroup}
                    style={{
                      padding: '8px 6px',
                      borderRadius: 10,
                      textAlign: 'center',
                      background: rec.unitsAvailable > 0 ? 'var(--color-success-soft)' : 'var(--color-white)',
                      border: '1px solid var(--color-border)',
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: '0.84rem', color: 'var(--color-primary)' }}>
                      {rec.bloodGroup}
                    </div>
                    <div style={{ fontSize: '0.74rem', fontWeight: 600 }}>
                      {rec.unitsAvailable} units
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {facility.openingHours.length > 0 && (
            <div className="meta-cell">
              <div className="meta-cell-label">Opening Hours</div>
              <div style={{ marginTop: 5, fontSize: '0.78rem', color: 'var(--color-slate)', display: 'grid', gap: 2 }}>
                {facility.openingHours.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
            </div>
          )}

          {facility.website && (
            <a
              href={facility.website}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline"
              style={{ justifyContent: 'flex-start' }}
            >
              <Globe size={15} />
              Visit Official Website
              <ExternalLink size={14} style={{ marginLeft: 'auto', opacity: 0.7 }} />
            </a>
          )}

          {facility.googleMapsUri && (
            <a
              href={facility.googleMapsUri}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: '0.78rem', color: 'var(--color-hospital)', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              View on Google Maps <ExternalLink size={12} />
            </a>
          )}

          <div className="disclaimer-banner">
            <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              Google Places identifies facility locations worldwide; verified stock counts are
              shown strictly from registered BloodLink AI database records.
            </span>
          </div>
        </div>

        <div className="modal-footer" style={{ flexWrap: 'wrap' }}>
          {isBlood && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onClose();
                onRegisterBank(facility);
              }}
            >
              <ShieldCheck size={15} />
              {facility.isRegistered ? 'Update Stock' : 'Register Bank'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              onClose();
              onRequestHere(facility);
            }}
          >
            <Siren size={15} />
            Request Blood
          </button>
          <a
            href={buildDirectionsUrl(facility.coords, userLocation, facility.placeId)}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
          >
            <Navigation size={15} />
            Directions
          </a>
        </div>
      </div>
    </div>
  );
}
