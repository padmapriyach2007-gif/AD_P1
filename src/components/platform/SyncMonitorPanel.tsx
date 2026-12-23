import { useEffect, useState } from 'react';
import { RefreshCw, Server, ShieldAlert } from 'lucide-react';
import { io } from 'socket.io-client';
import type { AuthUser } from '../../types/platform';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

interface SyncSourceRow {
  sourceName: string;
  displayName: string;
  syncIntervalMinutes: number;
  supportsWebhooks: boolean;
  connectionStatus: 'connected' | 'unconfigured' | 'error' | 'rate_limited';
  lastSyncStartedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastError: string | null;
  recordsSyncedTotal: number;
}

interface SyncLogRow {
  id: string;
  sourceName: string;
  regionQuery: string | null;
  recordsSynced: number;
  updatedCount: number;
  unchangedCount: number;
  conflictCount: number;
  durationMs: number | null;
  status: string;
  message: string;
  syncedAt: string;
}

interface SyncStatusPayload {
  databaseConnected: boolean;
  schedulerActive: boolean;
  syncIntervalMinutes: number;
  staleThresholdMinutes: number;
  sources: SyncSourceRow[];
  stats: {
    totalRecords: string;
    verifiedRecords: string;
    outdatedRecords: string;
    conflictRecords: string;
    lastSyncedAt: string | null;
  };
  logs: SyncLogRow[];
}

export function SyncMonitorPanel({ currentUser }: { currentUser: AuthUser }) {
  const [payload, setPayload] = useState<SyncStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [triggerMsg, setTriggerMsg] = useState<string | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/sync/status`, { signal: AbortSignal.timeout(7000) });
      if (res.ok) {
        setPayload((await res.json()) as SyncStatusPayload);
      }
    } catch {
      setPayload(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/sync/status`, { signal: AbortSignal.timeout(7000) });
        if (res.ok && active) {
          setPayload((await res.json()) as SyncStatusPayload);
        }
      } catch {
        if (active) setPayload(null);
      }
    };
    void init();

    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    socket.on('inventory:synced', () => {
      void init();
    });
    return () => {
      active = false;
      socket.disconnect();
    };
  }, []);

  const handleManualSync = async () => {
    if (!currentUser.token) {
      setTriggerMsg('Sign in as Administrator to trigger an immediate manual sync cycle.');
      return;
    }
    setTriggerMsg('Running synchronization cycle...');
    try {
      const res = await fetch(`${API_BASE}/api/sync/trigger`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      const data = (await res.json()) as { sourcesChecked?: number; updatedRecords?: number; errors?: string[]; error?: string };
      if (!res.ok) {
        setTriggerMsg(data.error || 'Manual sync rejected.');
      } else {
        setTriggerMsg(
          `Checked ${data.sourcesChecked ?? 0} configured source(s), updated ${data.updatedRecords ?? 0} record(s).` +
            (data.errors?.length ? ` Errors: ${data.errors.join('; ')}` : ''),
        );
        await loadStatus();
      }
    } catch {
      setTriggerMsg('Backend server unreachable.');
    }
  };

  return (
    <div className="ll-card ll-stack-sm">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="ll-card-title" style={{ margin: 0 }}>
            <Server size={16} color="#c62828" style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Automatic Blood Inventory Synchronization Monitor
          </h3>
          <div className="ll-muted" style={{ fontSize: '0.76rem' }}>
            Background scheduler runs every <strong>{payload?.syncIntervalMinutes ?? 10} min</strong> · Stale threshold:{' '}
            <strong>{payload?.staleThresholdMinutes ?? 120} min</strong> ·{' '}
            {payload?.stats.lastSyncedAt
              ? `Last synchronized: ${new Date(payload.stats.lastSyncedAt).toLocaleString()}`
              : 'No successful sync recorded yet'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="ll-btn ll-btn-outline" onClick={() => void loadStatus()}>
            <RefreshCw size={13} /> {loading ? 'Refreshing...' : 'Refresh Status'}
          </button>
          <button type="button" className="mp-glossy-btn" style={{ padding: '7px 14px', fontSize: '0.78rem' }} onClick={() => void handleManualSync()}>
            Run Manual Sync Now
          </button>
        </div>
      </div>

      {triggerMsg && <div className="ll-alert-ok" style={{ fontSize: '0.78rem' }}>{triggerMsg}</div>}

      {!payload ? (
        <div className="ll-alert-warn" style={{ fontSize: '0.78rem' }}>
          <ShieldAlert size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
          Sync engine status unavailable — start the backend server (`cd server && npm run dev`) to inspect live background synchronization.
        </div>
      ) : (
        <>
          <div className="ll-kpi-row">
            <div className="ll-kpi-card"><span>Synced Records</span><strong>{payload.stats.totalRecords}</strong></div>
            <div className="ll-kpi-card ok"><span>Verified Live</span><strong>{payload.stats.verifiedRecords}</strong></div>
            <div className="ll-kpi-card"><span>Outdated / Unverified</span><strong>{payload.stats.outdatedRecords}</strong></div>
            <div className="ll-kpi-card critical"><span>Source Conflicts</span><strong>{payload.stats.conflictRecords}</strong></div>
          </div>

          <div className="ll-stack-sm">
            {payload.sources.map((s) => (
              <div key={s.sourceName} className="ll-donor-row">
                <div>
                  <strong>{s.displayName}</strong> <code>({s.sourceName})</code>
                  <div className="ll-muted" style={{ fontSize: '0.74rem' }}>
                    Status: <strong>{s.connectionStatus}</strong> · Interval: {s.syncIntervalMinutes}m · Webhooks:{' '}
                    {s.supportsWebhooks ? 'Enabled' : 'Inactive'} · Total synced: {s.recordsSyncedTotal}
                    {s.lastSuccessfulSyncAt ? ` · Last success: ${new Date(s.lastSuccessfulSyncAt).toLocaleString()}` : ''}
                  </div>
                  {s.lastError && <div style={{ fontSize: '0.73rem', color: '#b91c1c' }}>Error: {s.lastError}</div>}
                </div>
              </div>
            ))}
          </div>

          {payload.logs.length > 0 && (
            <div className="ll-table-wrap">
              <table className="ll-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Trigger</th>
                    <th>Synced</th>
                    <th>Updated</th>
                    <th>Unchanged</th>
                    <th>Conflicts</th>
                    <th>Status</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {payload.logs.slice(0, 8).map((l) => (
                    <tr key={l.id}>
                      <td><code>{l.sourceName}</code></td>
                      <td>{l.regionQuery || 'scheduler'}</td>
                      <td>{l.recordsSynced}</td>
                      <td>{l.updatedCount}</td>
                      <td>{l.unchangedCount}</td>
                      <td>{l.conflictCount}</td>
                      <td>{l.status}</td>
                      <td className="ll-muted">{new Date(l.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
