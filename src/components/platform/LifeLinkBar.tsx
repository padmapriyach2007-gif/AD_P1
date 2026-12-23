import {
  AlertTriangle,
  BookOpen,
  Boxes,
  Building2,
  ClipboardCheck,
  Dna,
  HeartHandshake,
  LayoutDashboard,
  LogIn,
  MapPin,
  Megaphone,
  Radar,
  ClipboardPlus,
} from 'lucide-react';
import type { AuthUser, PlatformView, SupportedLanguage } from '../../types/platform';
import { LANGUAGE_LABELS, t } from '../../services/i18n';

interface LifeLinkBarProps {
  activeView: PlatformView;
  onSelectView: (view: PlatformView) => void;
  language: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  currentUser: AuthUser;
  isDemoMode: boolean;
  onOpenAuth: () => void;
}

const ITEMS: Array<{ id: PlatformView; labelKey: string; fallback?: string; icon: typeof MapPin }> = [
  { id: 'blood_request', labelKey: 'bloodRequest', fallback: 'Blood Request', icon: ClipboardPlus },
  { id: 'eraktkosh_portal', labelKey: 'eraktkoshPortal', fallback: 'eRaktKosh Blood Stock', icon: Boxes },
  { id: 'availability_dashboard', labelKey: 'availabilityDashboard', fallback: 'Availability Dashboard', icon: Building2 },
  { id: 'donor_availability', labelKey: 'donorAvailability', fallback: 'Donor Availability', icon: HeartHandshake },
  { id: 'bloodbee_hub', labelKey: 'bloodbeeHub', fallback: 'Bloodbee Form', icon: ClipboardCheck },
  { id: 'compat_guide', labelKey: 'compatGuide', fallback: 'Blood Guide', icon: BookOpen },
  { id: 'home', labelKey: 'commandMap', icon: MapPin },
  { id: 'inventory', labelKey: 'inventory', icon: Boxes },
  { id: 'radar', labelKey: 'radar', icon: Radar },
  { id: 'campaigns', labelKey: 'campaigns', icon: Megaphone },
  { id: 'rare_blood', labelKey: 'rareBlood', icon: Dna },
  { id: 'role_dashboard', labelKey: 'dashboard', icon: LayoutDashboard },
];

export function LifeLinkBar({
  activeView,
  onSelectView,
  language,
  onLanguageChange,
  currentUser,
  isDemoMode,
  onOpenAuth,
}: LifeLinkBarProps) {
  return (
    <>
      <div className="ll-nav-ribbon" role="navigation" aria-label="LifeLink 360 modules">
        <div className="ll-nav-tabs">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeView === item.id ||
              (item.id === 'home' &&
                ['blood_banks', 'donor', 'emergency', 'profile'].includes(activeView));
            return (
              <button
                key={item.id}
                type="button"
                className={`ll-nav-tab ${isActive ? 'active' : ''}`}
                onClick={() => onSelectView(item.id)}
              >
                <Icon size={14} />
                {item.fallback && t(language, item.labelKey) === item.labelKey ? item.fallback : t(language, item.labelKey)}
              </button>
            );
          })}
        </div>

        <div className="ll-nav-controls">
          <select
            aria-label="Select language"
            className="ll-lang-select"
            value={language}
            onChange={(e) => onLanguageChange(e.target.value as SupportedLanguage)}
          >
            {(Object.keys(LANGUAGE_LABELS) as SupportedLanguage[]).map((code) => (
              <option key={code} value={code}>
                {LANGUAGE_LABELS[code]}
              </option>
            ))}
          </select>

          <button type="button" className="ll-btn ll-btn-outline" onClick={onOpenAuth}>
            <LogIn size={13} />
            {currentUser.role.replace('_', ' ').toUpperCase()}
          </button>
        </div>
      </div>

      {isDemoMode && (
        <div className="ll-demo-banner" role="status">
          <AlertTriangle size={14} />
          <span>{t(language, 'demoBanner')}</span>
        </div>
      )}
    </>
  );
}
