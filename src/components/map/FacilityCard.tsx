import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Info,
  MapPin,
  Navigation,
  Phone,
  X,
} from 'lucide-react';
import type { BloodFacility, Coordinates } from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance, formatTimestamp } from '../../services/geo';

interface FacilityCardProps {
  facility: BloodFacility;
  userLocation: Coordinates | null;
  onClose: () => void;
  onViewDetails: (facility: BloodFacility) => void;
  onRequestHere: (facility: BloodFacility) => void;
  onShowFastestRoute?: (facility: BloodFacility) => void;
}

export function FacilityCard({
  facility,
  userLocation,
  onClose,
  onViewDetails,
  onRequestHere,
  onShowFastestRoute,
}: FacilityCardProps) {
  const isBlood = facility.kind !== 'hospital';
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
              {formatDistance(facility.distanceKm)}
              {facility.distanceSource === 'routes_api' ? ' drive' : ' away'}
            </span>
            {facility.durationText && (
              <span className="badge-pill neutral">
                <Clock size={11} />
                {facility.durationText}
              </span>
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
          <span>{facility.address}</span>
        </div>

        <div className="fc-info-row">
          <Phone size={15} />
          {facility.phone ? (
            <a href={`tel:${facility.phone.replace(/[^+\d]/g, '')}`}>{facility.phone}</a>
          ) : (
            <span style={{ color: 'var(--color-muted)' }}>Phone number unavailable</span>
          )}
        </div>

        {facility.openNow !== null && (
          <div className="fc-info-row">
            <Clock size={15} />
            <span style={{ color: facility.openNow ? 'var(--color-success)' : 'var(--color-primary)', fontWeight: 600 }}>
              {facility.openNow ? 'Open now' : 'Currently closed'}
            </span>
          </div>
        )}
      </div>

      <div className="fc-stock-box">
        <div className="fc-stock-title">
          <span>Blood Inventory Status</span>
          {facility.inventoryState === 'verified' ? (
            <span className="badge-pill success">
              <CheckCircle2 size={11} />
              Verified stock
            </span>
          ) : facility.inventoryState === 'unavailable' ? (
            <span className="badge-pill warning">
              <AlertTriangle size={11} />
              Inventory unavailable
            </span>
          ) : (
            <span className="badge-pill neutral">
              <HelpCircle size={11} />
              Not yet registered
            </span>
          )}
        </div>

        {facility.inventoryState === 'verified' && facility.inventory.length > 0 ? (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {facility.inventory.map((rec) => (
                <span
                  key={rec.bloodGroup}
                  className={`badge-pill ${rec.unitsAvailable > 0 ? 'success' : 'neutral'}`}
                >
                  {rec.bloodGroup}: {rec.unitsAvailable}u
                </span>
              ))}
            </div>
            <p className="fc-stock-copy" style={{ marginTop: 6 }}>
              Last verified update: {formatTimestamp(facility.lastInventoryUpdatedAt)}
            </p>
          </>
        ) : (
          <p className="fc-stock-copy">
            {facility.inventoryState === 'unavailable'
              ? 'This registered blood bank has not posted active stock counts right now.'
              : 'Google Places identifies this facility, not live blood stock. Call directly or '}
            {facility.inventoryState === 'not_registered' && (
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
                raise an emergency request
              </button>
            )}
            {facility.inventoryState === 'not_registered' ? '.' : ''}
          </p>
        )}
      </div>

      <div className="fc-actions">
        {onShowFastestRoute ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onShowFastestRoute(facility)}
          >
            <Navigation size={15} />
            Fastest Route
          </button>
        ) : (
          <a
            href={buildDirectionsUrl(facility.coords, userLocation, facility.placeId)}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
          >
            <Navigation size={15} />
            Directions
          </a>
        )}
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
