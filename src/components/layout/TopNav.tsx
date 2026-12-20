import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Building2,
  CheckCheck,
  MapPin,
} from 'lucide-react';
import type { NavTab, NotificationItem, UserProfile } from '../../types/bloodlink';
import { formatRelativeTime } from '../../services/geo';
import { BloodDropLogo } from '../icons/BrandIcons';

interface TopNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  notifications: NotificationItem[];
  onMarkAllRead: () => void;
  onMarkRead: (id: string) => void;
  activeRequestsCount: number;
  isFetchingMap: boolean;
  facilityCount: number;
  userProfile: UserProfile;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function TopNav({
  activeTab,
  onSelectTab,
  notifications,
  onMarkAllRead,
  onMarkRead,
  activeRequestsCount,
  isFetchingMap,
  facilityCount,
  userProfile,
}: TopNavProps) {
  const [openNotif, setOpenNotif] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setOpenNotif(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <header className="top-nav">
      <button
        type="button"
        className="brand-btn"
        onClick={() => onSelectTab('home')}
        aria-label="BloodLink AI Home"
      >
        <BloodDropLogo className="brand-logo-svg" />
        <span className="brand-text-wrap">
          <span className="brand-name">
            BloodLink <span>AI</span>
          </span>
          <span className="brand-sub">Smart Blood Bank Network</span>
        </span>
      </button>

      <nav className="top-nav-links" aria-label="Primary navigation">
        <button
          type="button"
          className={`top-nav-link ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => onSelectTab('home')}
        >
          <MapPin size={15} />
          Dashboard
        </button>
        <button
          type="button"
          className={`top-nav-link ${activeTab === 'blood_banks' ? 'active' : ''}`}
          onClick={() => onSelectTab('blood_banks')}
        >
          <Building2 size={15} />
          Blood Banks
        </button>
        <button
          type="button"
          className={`top-nav-link ${activeTab === 'emergency' ? 'active' : ''}`}
          onClick={() => onSelectTab('emergency')}
        >
          <Activity size={15} />
          Emergency Requests
          {activeRequestsCount > 0 && (
            <span className="nav-count-pill">{activeRequestsCount}</span>
          )}
        </button>
      </nav>

      <div className="top-nav-actions">
        <div
          className="live-status-pill"
          title="Live location data fetched from OpenStreetMap"
        >
          <span className={`live-dot ${isFetchingMap ? 'loading' : ''}`} />
          <span>{isFetchingMap ? 'Syncing map…' : `${facilityCount} live pins`}</span>
        </div>

        <div className="notif-wrap" ref={notifRef}>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Notifications (${unreadCount} unread)`}
            onClick={() => setOpenNotif((prev) => !prev)}
          >
            <Bell size={18} />
            {unreadCount > 0 && <span className="notif-badge">{unreadCount}</span>}
          </button>

          {openNotif && (
            <div className="notif-dropdown" role="menu">
              <div className="notif-header">
                <h3>Notifications</h3>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="text-link-btn"
                    onClick={onMarkAllRead}
                  >
                    <CheckCheck size={13} style={{ verticalAlign: '-2px', marginRight: 3 }} />
                    Mark all read
                  </button>
                )}
              </div>
              <div className="notif-list">
                {notifications.length === 0 ? (
                  <div className="notif-empty">You&apos;re all caught up.</div>
                ) : (
                  notifications.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`notif-item ${item.read ? '' : 'unread'}`}
                      onClick={() => {
                        onMarkRead(item.id);
                        if (item.targetTab) onSelectTab(item.targetTab);
                        setOpenNotif(false);
                      }}
                    >
                      <span className={`notif-dot ${item.read ? 'read' : ''}`} />
                      <span className="notif-content">
                        <span className="notif-title" style={{ display: 'block' }}>
                          {item.title}
                        </span>
                        <span className="notif-msg" style={{ display: 'block' }}>
                          {item.message}
                        </span>
                        <span className="notif-time" style={{ display: 'block' }}>
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="avatar-btn"
          onClick={() => onSelectTab('profile')}
          aria-label="Open profile"
        >
          <span className="avatar-circle">{getInitials(userProfile.fullName)}</span>
          <span className="avatar-blood-tag">{userProfile.bloodGroup}</span>
        </button>
      </div>
    </header>
  );
}
