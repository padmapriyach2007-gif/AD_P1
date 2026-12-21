import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Droplets, Filter, ShieldAlert } from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup } from '../../types/bloodlink';
import {
  COMPONENT_TYPES,
  type BloodComponentType,
  type InventoryBatch,
  type SupportedLanguage,
} from '../../types/platform';
import {
  classifyStockLevel,
  computeExpiryMeta,
  computeRedistributionSuggestions,
  sortBatchesFEFO,
} from '../../services/lifelinkLogic';
import { StockBarChart } from './AnalyticsCharts';
import { t } from '../../services/i18n';

interface InventoryCenterViewProps {
  batches: InventoryBatch[];
  language: SupportedLanguage;
  isDemo: boolean;
  onRequestTransfer: (payload: {
    fromBankId: string;
    fromBankName: string;
    toBankId: string;
    toBankName: string;
    bloodGroup: BloodGroup;
    componentType: BloodComponentType;
    units: number;
  }) => void;
}

export function InventoryCenterView({
  batches,
  language,
  isDemo,
  onRequestTransfer,
}: InventoryCenterViewProps) {
  const [groupFilter, setGroupFilter] = useState<'ALL' | BloodGroup>('ALL');
  const [compFilter, setCompFilter] = useState<'ALL' | BloodComponentType>('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [showExpired, setShowExpired] = useState(false);

  const cities = useMemo(
    () => Array.from(new Set(batches.map((b) => b.city))).sort(),
    [batches],
  );

  const fefoBatches = useMemo(() => {
    return sortBatchesFEFO(batches, showExpired).filter((b) => {
      if (groupFilter !== 'ALL' && b.bloodGroup !== groupFilter) return false;
      if (compFilter !== 'ALL' && b.componentType !== compFilter) return false;
      if (cityFilter !== 'ALL' && b.city !== cityFilter) return false;
      return true;
    });
  }, [batches, cityFilter, compFilter, groupFilter, showExpired]);

  const usableBatches = useMemo(() => sortBatchesFEFO(batches, false), [batches]);

  const stockByGroup = useMemo(() => {
    return BLOOD_GROUPS.map((bg) => ({
      bloodGroup: bg,
      units: usableBatches
        .filter((b) => b.bloodGroup === bg)
        .reduce((sum, b) => sum + b.unitsAvailable, 0),
    }));
  }, [usableBatches]);

  const expiringSoonCount = useMemo(
    () =>
      usableBatches.filter((b) => {
        const meta = computeExpiryMeta(b.expiryDate);
        return meta.status === 'expiring_48h' || meta.status === 'expiring_7d';
      }).length,
    [usableBatches],
  );

  const expiredQuarantined = useMemo(
    () => batches.filter((b) => computeExpiryMeta(b.expiryDate).status === 'expired').length,
    [batches],
  );

  const suggestions = useMemo(() => computeRedistributionSuggestions(batches), [batches]);

  return (
    <div className="ll-page">
      <div className="ll-page-head">
        <div>
          <h2>Centralized Blood Bank Inventory &amp; FEFO Monitor</h2>
          <p className="ll-muted">
            Batch-level blood stock ordered First Expiry First Out (FEFO). Expired units are automatically excluded from usable supply.
          </p>
        </div>
        {isDemo && <span className="ll-demo-chip">DEMO DATA</span>}
      </div>

      {/* Summary Grid for all 8 Blood Groups */}
      <div className="ll-group-grid">
        {stockByGroup.map(({ bloodGroup, units }) => {
          const level = classifyStockLevel(units);
          return (
            <button
              key={bloodGroup}
              type="button"
              className={`ll-group-card ll-level-${level} ${groupFilter === bloodGroup ? 'selected' : ''}`}
              onClick={() => setGroupFilter((prev) => (prev === bloodGroup ? 'ALL' : bloodGroup))}
            >
              <span className="ll-group-badge">
                <Droplets size={13} /> {bloodGroup}
              </span>
              <strong>{units} u</strong>
              <span className="ll-group-status">{t(language, level)}</span>
            </button>
          );
        })}
      </div>

      <div className="ll-split-2">
        <div className="ll-card">
          <div className="ll-card-head">
            <h3 className="ll-card-title">Usable Stock by Blood Group</h3>
            <span className="ll-muted">Excludes expired batches</span>
          </div>
          <StockBarChart data={stockByGroup} />
        </div>

        <div className="ll-card">
          <div className="ll-card-head">
            <h3 className="ll-card-title">
              <AlertTriangle size={16} color="#d97706" /> Expiry &amp; Waste Prevention
            </h3>
            <span className="ll-badge ll-badge-amber">{expiringSoonCount} expiring ≤7d</span>
          </div>
          <p className="ll-muted" style={{ marginBottom: 10 }}>
            {expiredQuarantined} expired batch(es) quarantined automatically. Review redistribution suggestions to minimize waste.
          </p>
          {suggestions.length === 0 ? (
            <div className="ll-empty-sm">Stock is currently balanced across registered blood banks.</div>
          ) : (
            <div className="ll-stack-sm">
              {suggestions.map((s) => (
                <div key={`${s.fromBankId}-${s.toBankId}-${s.bloodGroup}-${s.componentType}`} className="ll-suggestion">
                  <div>
                    <strong>
                      {s.units}u {s.bloodGroup} {s.componentType}
                    </strong>
                    <div className="ll-muted">
                      {s.fromBankName} → {s.toBankName}
                    </div>
                    <div className="ll-muted" style={{ fontSize: '0.73rem' }}>{s.reason}</div>
                  </div>
                  <button
                    type="button"
                    className="ll-btn ll-btn-outline"
                    onClick={() => onRequestTransfer(s)}
                  >
                    <ArrowLeftRight size={13} /> Propose Transfer
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Filters & Batch Table */}
      <div className="ll-card">
        <div className="ll-filter-bar">
          <span className="ll-filter-label">
            <Filter size={14} /> Filters:
          </span>
          <select className="ll-input" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value as 'ALL' | BloodGroup)}>
            <option value="ALL">All Blood Groups</option>
            {BLOOD_GROUPS.map((bg) => (
              <option key={bg} value={bg}>{bg}</option>
            ))}
          </select>
          <select className="ll-input" value={compFilter} onChange={(e) => setCompFilter(e.target.value as 'ALL' | BloodComponentType)}>
            <option value="ALL">All Components</option>
            {COMPONENT_TYPES.map((ct) => (
              <option key={ct} value={ct}>{ct}</option>
            ))}
          </select>
          <select className="ll-input" value={cityFilter} onChange={(e) => setCityFilter(e.target.value)}>
            <option value="ALL">All Cities</option>
            {cities.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <label className="ll-check-inline">
            <input
              type="checkbox"
              checked={showExpired}
              onChange={(e) => setShowExpired(e.target.checked)}
            />
            Show quarantined expired batches
          </label>
        </div>

        <div className="ll-table-wrap">
          <table className="ll-table">
            <thead>
              <tr>
                <th>Batch ID</th>
                <th>Blood Bank</th>
                <th>Group</th>
                <th>Component</th>
                <th>Units</th>
                <th>Collection</th>
                <th>Expiry (FEFO)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {fefoBatches.map((batch) => {
                const exp = computeExpiryMeta(batch.expiryDate);
                const level = exp.status === 'expired' ? 'unavailable' : classifyStockLevel(batch.unitsAvailable);
                return (
                  <tr key={batch.id} className={exp.status === 'expired' ? 'll-row-expired' : ''}>
                    <td><code>{batch.batchCode}</code></td>
                    <td>
                      <strong>{batch.bloodBankName}</strong>
                      <div className="ll-muted" style={{ fontSize: '0.73rem' }}>{batch.city}</div>
                    </td>
                    <td><span className="ll-blood-pill">{batch.bloodGroup}</span></td>
                    <td>{batch.componentType}</td>
                    <td><strong>{batch.unitsAvailable}</strong></td>
                    <td>{batch.collectionDate}</td>
                    <td>
                      <span className={`ll-exp-pill ll-exp-${exp.status}`}>
                        {batch.expiryDate} ({exp.label})
                      </span>
                    </td>
                    <td>
                      <span className={`ll-status-pill ll-st-${level}`}>
                        {exp.status === 'expired' ? 'Expired' : t(language, level)}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {fefoBatches.length === 0 && (
                <tr>
                  <td colSpan={8} className="ll-empty-td">
                    <ShieldAlert size={16} /> No blood batches match the active filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
