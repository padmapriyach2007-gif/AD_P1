import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Droplets,
  HelpCircle,
  Loader2,
  Navigation,
  Phone,
  PlusCircle,
} from 'lucide-react';
import type { BloodFacility, BloodGroup, Coordinates } from '../../types/bloodlink';
import { buildDirectionsUrl, formatDistance, formatTimestamp } from '../../services/geo';

interface NearbySidePanelProps {
  open: boolean;
  onToggleOpen: () => void;
  facilities: BloodFacility[];
  selectedFacilityId: string | null;
  selectedBloodGroup: BloodGroup | null;
  effectiveRadiusKm: number;
  expandedFromKm: number | null;
  usedRoutesApi: boolean;
  locationLabel: string | null;
  isLoading: boolean;
  userLocation: Coordinates | null;
  onSelectFacility: (facility: BloodFacility) => void;
  onExpandRadius: () => void;
  onOpenRegisterBank: (facility?: BloodFacility | null) => void;
}

export function NearbySidePanel({
  open,
  onToggleOpen,
  facilities,
  selectedFacilityId,
  selectedBloodGroup,
  effectiveRadiusKm,
  expandedFromKm,
  usedRoutesApi,
  locationLabel,
  isLoading,
  userLocation,
  onSelectFacility,
  onExpandRadius,
  onOpenRegisterBank,
}: NearbySidePanelProps) {
  return (
    <aside className={`nearby-side-panel ${open ? 'open' : 'collapsed'}`} aria-label="Nearby blood banks and hospitals">
      <button
        type="button"
        className="side-panel-toggle"
        onClick={onToggleOpen}
        aria-label={open ? 'Collapse nearby facilities panel' : 'Expand nearby facilities panel'}
        title={open ? 'Collapse list' : 'Show nearby list'}
      >
        {open ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
      </button>

      {open && (
        <div className="side-panel-inner">
          <div className="side-panel-head">
            <div>
              <h2 className="side-panel-title">Nearby Facilities</h2>
              <p className="side-panel-sub">
                {locationLabel || 'Detecting location…'} · Within {effectiveRadiusKm} km
                {expandedFromKm ? ` (expanded from ${expandedFromKm} km)` : ''}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => onOpenRegisterBank(null)}
              title="Register a blood bank to publish verified stock"
            >
              <PlusCircle size={13} />
              Register
            </button>
          </div>

          <div className="side-panel-sort-note">
            <span>
              Sorted by: <strong>Verified stock</strong> →{' '}
              {usedRoutesApi ? <strong>Drive time</strong> : <strong>Distance</strong>}
            </span>
            {selectedBloodGroup && (
              <span className="badge-pill blood">{selectedBloodGroup} compatible</span>
            )}
          </div>

          <div className="side-panel-list">
            {isLoading && (
              <div className="side-panel-empty">
                <Loader2 size={20} className="spin" color="#d92332" />
                <span>Searching Google Places &amp; verified stock…</span>
              </div>
            )}

            {!isLoading && facilities.length === 0 && (
              <div className="side-panel-empty">
                <Droplets size={22} color="#7f8ea3" />
                <strong>No facilities loaded yet</strong>
                <span>
                  Allow GPS access or search any city/country to discover nearby hospitals and blood
                  banks.
                </span>
                {effectiveRadiusKm < 100 && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onExpandRadius}>
                    Expand search radius
                  </button>
                )}
              </div>
            )}

            {!isLoading &&
              facilities.map((facility) => {
                const isSelected = facility.id === selectedFacilityId;
                const isBlood = facility.kind !== 'hospital';
                return (
                  <div
                    key={facility.id}
                    role="button"
                    tabIndex={0}
                    className={`sp-item ${isSelected ? 'selected' : ''} ${
                      facility.hasCompatibleVerifiedStock ? 'verified-highlight' : ''
                    }`}
                    onClick={() => onSelectFacility(facility)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectFacility(facility);
                      }
                    }}
                  >
                    <div className="sp-item-top">
                      <span className={`badge-pill ${isBlood ? 'blood' : 'hospital'}`}>
                        {isBlood ? <Droplets size={11} /> : <Building2 size={11} />}
                        {facility.kind === 'blood_bank'
                          ? 'Blood Bank'
                          : facility.kind === 'donation_center'
                            ? 'Donation Center'
                            : 'Hospital'}
                      </span>

                      {facility.inventoryState === 'verified' ? (
                        <span className="badge-pill success">
                          <CheckCircle2 size={11} />
                          Verified stock
                          {selectedBloodGroup && facility.compatibleUnitsAvailable > 0
                            ? ` (${facility.compatibleUnitsAvailable}u)`
                            : ''}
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

                    <div className="sp-item-name">{facility.name}</div>
                    <div className="sp-item-addr">{facility.address}</div>

                    <div className="sp-item-metrics">
                      <span>
                        <Navigation size={12} />
                        {formatDistance(facility.distanceKm)}
                        {facility.distanceSource === 'routes_api' ? ' drive' : ' away'}
                      </span>
                      {facility.durationText && (
                        <span>
                          <Clock size={12} />
                          {facility.durationText}
                        </span>
                      )}
                      {facility.phone && (
                        <a
                          href={`tel:${facility.phone.replace(/[^+\d]/g, '')}`}
                          onClick={(e) => e.stopPropagation()}
                          style={{ color: 'var(--color-hospital)', fontWeight: 600 }}
                        >
                          <Phone size={11} /> Call
                        </a>
                      )}
                    </div>

                    {facility.isRegistered && facility.lastInventoryUpdatedAt && (
                      <div className="sp-item-updated">
                        Updated {formatTimestamp(facility.lastInventoryUpdatedAt)}
                      </div>
                    )}

                    <div className="sp-item-actions">
                      <a
                        href={buildDirectionsUrl(facility.coords, userLocation, facility.placeId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-primary btn-sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Navigation size={12} />
                        Directions
                      </a>
                      {!facility.isRegistered && isBlood && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenRegisterBank(facility);
                          }}
                        >
                          Claim / Verify
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </aside>
  );
}
