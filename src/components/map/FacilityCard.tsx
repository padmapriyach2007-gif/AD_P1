import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Info,
  MapPin,
  Navigation,
  Phone,
  X,
} from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance } from '../../services/geo';
import { reverseGeocode } from '../../services/osm';

interface FacilityCardProps {
  facility: BloodFacility;
  userLocation: Coordinates | null;
  onClose: () => void;
  onViewDetails: (facility: BloodFacility) => void;
  onRequestHere: (facility: BloodFacility) => void;
}

export function FacilityCard({
  facility,
  userLocation,
  onClose,
  onViewDetails,
  onRequestHere,
}: FacilityCardProps) {
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(facility.address);
  const [loadingAddress, setLoadingAddress] = useState(false);

  useEffect(() => {
    setResolvedAddress(facility.address);
    if (facility.address) {
      setLoadingAddress(false);
      return;
    }

    const controller = new AbortController();
    setLoadingAddress(true);
    reverseGeocode(facility.coords, controller.signal)
      .then((addr) => {
        if (!controller.signal.aborted) {
          setResolvedAddress(addr);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingAddress(false);
      });

    return () => controller.abort();
  }, [facility]);

  const isBlood = facility.kind === 'blood_bank' || facility.kind === 'donation_center';
  const kindLabel =
    facility.kind === 'blood_bank'
      ? 'Blood Bank'
      : facility.kind === 'donation_center'
        ? 'Donation Center'
        : 'Hospital';

  return (
    <section
      className="facility-float-card"
      role="dialog"
      aria-label={`${facility.name} details`}
    >
      <div className="sheet-grab-handle" aria-hidden="true" />

      <div className="fc-top">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="fc-badge-row">
            <span className={`badge-pill ${isBlood ? 'blood' : 'hospital'}`}>
              {kindLabel}
            </span>
            <span className="badge-pill distance">
              {formatDistance(facility.distanceKm)} away
            </span>
            {facility.isEmergency && !isBlood && (
              <span className="badge-pill warning">Emergency</span>
            )}
          </div>
          <h3 className="fc-title">{facility.name}</h3>
        </div>
        <button
          type="button"
          className="fc-close-btn"
          onClick={onClose}
          aria-label="Close facility card"
        >
          <X size={16} />
        </button>
      </div>

      <div className="fc-info-list">
        <div className="fc-info-row">
          <MapPin size={15} />
          <span>
            {loadingAddress
              ? 'Looking up street address…'
              : resolvedAddress || 'Exact street address not listed in OpenStreetMap'}
          </span>
        </div>

        <div className="fc-info-row">
          <Phone size={15} />
          {facility.phone ? (
            <a href={`tel:${facility.phone.replace(/[^+\d]/g, '')}`}>{facility.phone}</a>
          ) : (
            <span style={{ color: 'var(--color-muted)' }}>
              Contact number unavailable on OpenStreetMap
            </span>
          )}
        </div>

        {facility.openingHours && (
          <div className="fc-info-row">
            <Clock size={15} />
            <span>{facility.openingHours}</span>
          </div>
        )}
      </div>

      <div className="fc-stock-box">
        <div className="fc-stock-title">
          <span>Blood Group Availability</span>
          <span className="badge-pill warning">
            <AlertTriangle size={11} />
            Unverified
          </span>
        </div>
        {facility.verifiedInventory ? (
          <p className="fc-stock-copy">Verified inventory data connected.</p>
        ) : (
          <p className="fc-stock-copy">
            Live stock feed is not connected for this facility. Please call directly or{' '}
            <button
              type="button"
              onClick={() => onRequestHere(facility)}
              style={{
                border: 'none',
                background: 'none',
                padding: 0,
                color: 'var(--color-primary)',
                fontWeight: 700,
                textDecoration: 'underline',
              }}
            >
              create a request
            </button>{' '}
            to verify availability.
          </p>
        )}
      </div>

      <div className="fc-actions">
        <a
          href={buildDirectionsUrl(facility.coords, userLocation)}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-primary"
        >
          <Navigation size={15} />
          Directions
        </a>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => onViewDetails(facility)}
        >
          <Info size={15} />
          View Details
        </button>
      </div>
    </section>
  );
}
