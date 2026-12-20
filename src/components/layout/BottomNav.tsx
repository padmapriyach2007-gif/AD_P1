import { Building2, Home, Siren, User } from 'lucide-react';
import type { NavTab } from '../../types/bloodlink';
import { DonorFabIcon } from '../icons/BrandIcons';

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeRequestsCount: number;
}

export function BottomNav({
  activeTab,
  onSelectTab,
  activeRequestsCount,
}: BottomNavProps) {
  const isDonorActive = activeTab === 'donor';

  return (
    <div className="bottom-nav-anchor">
      <nav className="bottom-nav-pill" aria-label="Bottom navigation">
        <button
          type="button"
          className={`bnav-item ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => onSelectTab('home')}
          aria-current={activeTab === 'home' ? 'page' : undefined}
        >
          <Home size={20} strokeWidth={activeTab === 'home' ? 2.4 : 2} />
          <span>Home</span>
        </button>

        <button
          type="button"
          className={`bnav-item ${activeTab === 'blood_banks' ? 'active' : ''}`}
          onClick={() => onSelectTab('blood_banks')}
          aria-current={activeTab === 'blood_banks' ? 'page' : undefined}
        >
          <Building2 size={20} strokeWidth={activeTab === 'blood_banks' ? 2.4 : 2} />
          <span>Banks</span>
        </button>

        {/* Elevated circular DONOR center button */}
        <div className="donor-fab-slot">
          <button
            type="button"
            className={`donor-fab-button ${isDonorActive ? 'active' : ''}`}
            onClick={() => onSelectTab('donor')}
            aria-label="Open Donor Dashboard"
            aria-current={isDonorActive ? 'page' : undefined}
          >
            <span className="donor-fab-ring" aria-hidden="true" />
            <DonorFabIcon className="donor-fab-icon" />
            <span className="donor-fab-inner-label">DONOR</span>
          </button>
          <span className={`donor-fab-caption ${isDonorActive ? 'active' : ''}`}>
            Donor
          </span>
        </div>

        <button
          type="button"
          className={`bnav-item ${activeTab === 'emergency' ? 'active' : ''}`}
          onClick={() => onSelectTab('emergency')}
          aria-current={activeTab === 'emergency' ? 'page' : undefined}
        >
          <Siren size={20} strokeWidth={activeTab === 'emergency' ? 2.4 : 2} />
          <span>Emergency</span>
          {activeRequestsCount > 0 && (
            <span className="bnav-badge">{activeRequestsCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`bnav-item ${activeTab === 'profile' ? 'active' : ''}`}
          onClick={() => onSelectTab('profile')}
          aria-current={activeTab === 'profile' ? 'page' : undefined}
        >
          <User size={20} strokeWidth={activeTab === 'profile' ? 2.4 : 2} />
          <span>Profile</span>
        </button>
      </nav>
    </div>
  );
}
