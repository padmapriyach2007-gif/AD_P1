import type { BloodGroup } from '../../types/bloodlink';

interface StockBarChartProps {
  data: Array<{ bloodGroup: BloodGroup; units: number }>;
}

export function StockBarChart({ data }: StockBarChartProps) {
  const maxUnits = Math.max(10, ...data.map((d) => d.units));

  return (
    <div className="ll-chart-wrap" aria-label="Blood group inventory chart">
      <div className="ll-bar-chart">
        {data.map((item) => {
          const pct = Math.max(6, Math.round((item.units / maxUnits) * 100));
          const tone =
            item.units === 0
              ? '#94a3b8'
              : item.units <= 3
                ? '#c62828'
                : item.units <= 10
                  ? '#d97706'
                  : '#059669';
          return (
            <div key={item.bloodGroup} className="ll-bar-col">
              <span className="ll-bar-value">{item.units}</span>
              <div className="ll-bar-track">
                <div
                  className="ll-bar-fill"
                  style={{ height: `${pct}%`, background: tone }}
                  title={`${item.bloodGroup}: ${item.units} unit(s)`}
                />
              </div>
              <span className="ll-bar-label">{item.bloodGroup}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TrendLineChartProps {
  data: Array<{ month: string; donations: number; requests: number }>;
}

export function TrendLineChart({ data }: TrendLineChartProps) {
  const maxVal = Math.max(50, ...data.flatMap((d) => [d.donations, d.requests]));
  const width = 460;
  const height = 160;
  const padX = 28;
  const padY = 18;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const toPoint = (val: number, idx: number) => {
    const x = padX + (data.length > 1 ? (idx / (data.length - 1)) * innerW : innerW / 2);
    const y = padY + innerH - (val / maxVal) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };

  const donationLine = data.map((d, i) => toPoint(d.donations, i)).join(' ');
  const requestLine = data.map((d, i) => toPoint(d.requests, i)).join(' ');

  return (
    <div className="ll-chart-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} className="ll-line-svg" role="img" aria-label="Monthly donations vs emergency requests">
        {[0, 0.5, 1].map((t) => {
          const y = padY + innerH * (1 - t);
          return (
            <line
              key={t}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="#e2e8f0"
              strokeDasharray="4 4"
            />
          );
        })}
        <polyline fill="none" stroke="#059669" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" points={donationLine} />
        <polyline fill="none" stroke="#c62828" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" points={requestLine} />
        {data.map((d, i) => {
          const x = padX + (data.length > 1 ? (i / (data.length - 1)) * innerW : innerW / 2);
          const yDon = padY + innerH - (d.donations / maxVal) * innerH;
          const yReq = padY + innerH - (d.requests / maxVal) * innerH;
          return (
            <g key={d.month}>
              <circle cx={x} cy={yDon} r="4" fill="#059669" />
              <circle cx={x} cy={yReq} r="4" fill="#c62828" />
              <text x={x} y={height - 2} textAnchor="middle" fontSize="10" fill="#64748b">
                {d.month}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="ll-chart-legend">
        <span><i style={{ background: '#059669' }} /> Donations</span>
        <span><i style={{ background: '#c62828' }} /> Requests</span>
      </div>
    </div>
  );
}
