import { AlertTriangle, Building2, CheckCircle2, Droplet, MapPin } from 'lucide-react';
import {
  BLOOD_GROUPS,
  type BloodGroup,
  type MapFilterCategory,
} from '../../types/bloodlink';

interface FilterBarProps {
  visible: boolean;
  category: MapFilterCategory;
  onCategoryChange: (cat: MapFilterCategory) => void;
  selectedBloodGroup: BloodGroup | null;
  onBloodGroupChange: (group: BloodGroup | null) => void;
  radiusKm: number;
  onRadiusChange: (km: number) => void;
  bloodBankCount: number;
  hospitalCount: number;
  nearbyCount: number;
  verifiedCount: number;
}

export function FilterBar({
  visible,
  category,
  onCategoryChange,
  selectedBloodGroup,
  onBloodGroupChange,
  radiusKm,
  onRadiusChange,
  bloodBankCount,
  hospitalCount,
  nearbyCount,
  verifiedCount,
}: FilterBarProps) {
  if (!visible && !selectedBloodGroup) return null;

  return (
    <div className="filter-panel">
      {visible && (
        <div className="filter-strip" role="toolbar" aria-label="Map filters">
          <button
            type="button"
            className={`filter-chip ${category === 'all_facilities' ? 'active' : ''}`}
            onClick={() => onCategoryChange('all_facilities')}
          >
            All ({bloodBankCount + hospitalCount})
          </button>

          <button
            type="button"
            className={`filter-chip ${category === 'all_blood_banks' ? 'active' : ''}`}
            onClick={() => onCategoryChange('all_blood_banks')}
          >
            <Droplet size={13} />
            Blood Banks ({bloodBankCount})
          </button>

          <button
            type="button"
            className={`filter-chip ${category === 'verified_only' ? 'active' : ''}`}
            onClick={() => onCategoryChange('verified_only')}
          >
            <CheckCircle2 size={13} />
            Verified Stock ({verifiedCount})
          </button>

          <button
            type="button"
            className={`filter-chip ${category === 'nearby' ? 'active' : ''}`}
            onClick={() => onCategoryChange('nearby')}
          >
            <MapPin size={13} />
            ≤5 km ({nearbyCount})
          </button>

          <button
            type="button"
            className={`filter-chip ${category === 'hospitals' ? 'active' : ''}`}
            onClick={() => onCategoryChange('hospitals')}
          >
            <Building2 size={13} />
            Hospitals ({hospitalCount})
          </button>

          <select
            className="radius-select-chip"
            aria-label="Search radius"
            value={radiusKm}
            onChange={(e) => onRadiusChange(Number(e.target.value))}
          >
            <option value={5}>Radius: 5 km</option>
            <option value={10}>Radius: 10 km</option>
            <option value={25}>Radius: 25 km</option>
            <option value={50}>Radius: 50 km</option>
            <option value={100}>Radius: 100 km</option>
          </select>

          <span className="filter-divider" aria-hidden="true" />

          {BLOOD_GROUPS.map((group) => {
            const active = selectedBloodGroup === group;
            return (
              <button
                key={group}
                type="button"
                className={`filter-chip blood-chip ${active ? 'active' : ''}`}
                onClick={() => onBloodGroupChange(active ? null : group)}
                title={`Prioritize blood banks with verified compatible stock for ${group}`}
              >
                {group}
              </button>
            );
          })}
        </div>
      )}

      {selectedBloodGroup && verifiedCount === 0 && (
        <div className="inventory-notice-banner" role="status">
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>
            No nearby registered blood banks have published verified{' '}
            <strong>{selectedBloodGroup}</strong>-compatible inventory yet. Unregistered Google
            Places facilities are still shown so you can call them directly.
          </span>
        </div>
      )}
    </div>
  );
}
