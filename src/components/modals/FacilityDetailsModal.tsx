import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  Globe,
  Navigation,
  Phone,
  Siren,
  X,
} from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import {
  buildDirectionsUrl,
  buildOsmViewUrl,
  formatCoords,
  formatDistance,
} from '../../services/geo';
import { reverseGeocode } from '../../services/osm';

interface FacilityDetailsModalProps {
  facility: BloodFacility | null;
  userLocation: Coordinates | null;
  onClose: () => void;
  onRequestHere: (facility: BloodFacility) => void;
  onCopySuccess: (message: string) => void;
}

export function FacilityDetailsModal({
  facility,
  userLocation,
  onClose,
  onRequestHere,
  onCopySuccess,
}: FacilityDetailsModalProps) {
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);

  useEffect(() => {
    if (!facility) return;
    setResolvedAddress(facility.address);
    if (facility.address) return;

    const controller = new AbortController();
    reverseGeocode(facility.coords, controller.signal).then((addr) => {
      if (!controller.signal.aborted && addr) {
        setResolvedAddress(addr);
      }
    });
    return () => controller.abort();
  }, [facility]);

  if (!facility) return null;

  const isBlood = facility.kind !== 'hospital';
  const kindLabel =
    facility.kind === 'blood_bank'
      ? 'Blood Bank'
      : facility.kind === 'donation_center'
        ? 'Blood Donation Center'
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
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${facility.name} full details`}
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <div className="fc-badge-row">
              <span className={`badge-pill ${isBlood ? 'blood' : 'hospital'}`}>
                {kindLabel}
              </span>
              <span className="badge-pill distance">
                {formatDistance(facility.distanceKm)} away
              </span>
              <span className="badge-pill warning">
                <AlertTriangle size={11} />
                Stock unverified
              </span>
            </div>
            <h2 className="modal-title">{facility.name}</h2>
          </div>
          <button
            type="button"
            className="fc-close-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="meta-table">
            <div className="meta-cell" style={{ gridColumn: '1 / -1' }}>
              <div className="meta-cell-label">Full Address</div>
              <div className="meta-cell-val">
                {resolvedAddress || 'Not listed in OpenStreetMap — use Directions for exact pin.'}
              </div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">Phone / Contact</div>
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
              <div className="meta-cell-label">Opening Hours</div>
              <div className="meta-cell-val">
                {facility.openingHours || (
                  <span style={{ color: 'var(--color-muted)' }}>Not reported</span>
                )}
              </div>
            </div>

            <div className="meta-cell">
              <div className="meta-cell-label">Operator</div>
              <div className="meta-cell-val">
                {facility.operator || (
                  <span style={{ color: 'var(--color-muted)' }}>Not specified</span>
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
                  title="Copy coordinates"
                  aria-label="Copy coordinates"
                >
                  <Copy size={12} />
                </button>
              </div>
            </div>
          </div>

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

          <div className="disclaimer-banner">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Real-time inventory transparency:</strong> BloodLink AI does not display
              estimated or fabricated blood stock counts. This facility&apos;s location is sourced live
              from OpenStreetMap, and verified blood group inventory requires connecting the
              facility&apos;s live API or confirming directly by phone.
            </div>
          </div>

          <a
            href={buildOsmViewUrl(facility.osmType, facility.osmId)}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontSize: '0.77rem',
              color: 'var(--color-slate)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            View source record on OpenStreetMap ({facility.osmType}/{facility.osmId})
            <ExternalLink size={12} />
          </a>
        </div>

        <div className="modal-footer" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              onClose();
              onRequestHere(facility);
            }}
          >
            <Siren size={15} />
            Request Blood Here
          </button>
          <a
            href={buildDirectionsUrl(facility.coords, userLocation)}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
          >
            <Navigation size={15} />
            Open Directions
          </a>
        </div>
      </div>
    </div>
  );
}
