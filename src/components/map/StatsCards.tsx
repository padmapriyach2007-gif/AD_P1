import { Activity, Droplets, HeartHandshake, Siren } from 'lucide-react';
import type { NavTab } from '../../types/bloodlink';

interface StatsCardsProps {
  bloodBankCount: number;
  hospitalCount: number;
  activeRequestsCount: number;
  verifiedBloodGroupCount: number;
  registeredDonorsCount: number;
  onNavigate: (tab: NavTab) => void;
  onRequestBlood: () => void;
}

export function StatsCards({
  bloodBankCount,
  hospitalCount,
  activeRequestsCount,
  verifiedBloodGroupCount,
  registeredDonorsCount,
  onNavigate,
  onRequestBlood,
}: StatsCardsProps) {
  return (
    <aside className="floating-stats-rail" aria-label="Quick network statistics">
      <button
        type="button"
        className="stat-card"
        onClick={() => onNavigate('blood_banks')}
        title="View nearby blood banks from OpenStreetMap"
      >
        <span className="stat-icon red">
          <Droplets size={17} />
        </span>
        <span className="stat-meta">
          <span className="stat-value" style={{ display: 'block' }}>
            {bloodBankCount}
          </span>
          <span className="stat-label" style={{ display: 'block' }}>
            Nearby Blood Banks
          </span>
          <span className="stat-sub" style={{ display: 'block' }}>
            +{hospitalCount} hospitals mapped
          </span>
        </span>
      </button>

      <button
        type="button"
        className="stat-card"
        onClick={() => (activeRequestsCount > 0 ? onNavigate('emergency') : onRequestBlood())}
        title="View or submit an emergency blood request"
      >
        <span className="stat-icon navy">
          <Siren size={17} />
        </span>
        <span className="stat-meta">
          <span className="stat-value" style={{ display: 'block' }}>
            {activeRequestsCount}
          </span>
          <span className="stat-label" style={{ display: 'block' }}>
            Active Requests
          </span>
          <span className="stat-sub" style={{ display: 'block' }}>
            {activeRequestsCount > 0 ? 'Tap to manage' : 'Tap to create'}
          </span>
        </span>
      </button>

      <button
        type="button"
        className="stat-card"
        onClick={() => onNavigate('blood_banks')}
        title="Live inventory requires verified blood bank API feeds"
      >
        <span className="stat-icon blue">
          <Activity size={17} />
        </span>
        <span className="stat-meta">
          <span className="stat-value" style={{ display: 'block' }}>
            {verifiedBloodGroupCount > 0 ? `${verifiedBloodGroupCount}/8` : '—'}
          </span>
          <span className="stat-label" style={{ display: 'block' }}>
            Available Groups
          </span>
          <span className="stat-sub" style={{ display: 'block' }}>
            {verifiedBloodGroupCount > 0 ? 'Verified feeds' : 'No live stock feed'}
          </span>
        </span>
      </button>

      <button
        type="button"
        className="stat-card"
        onClick={() => onNavigate('donor')}
        title="Open Donor Dashboard"
      >
        <span className="stat-icon green">
          <HeartHandshake size={17} />
        </span>
        <span className="stat-meta">
          <span className="stat-value" style={{ display: 'block' }}>
            {registeredDonorsCount}
          </span>
          <span className="stat-label" style={{ display: 'block' }}>
            Registered Donors
          </span>
          <span className="stat-sub" style={{ display: 'block' }}>
            {registeredDonorsCount > 0 ? 'Local profile active' : 'Join as donor'}
          </span>
        </span>
      </button>
    </aside>
  );
}
