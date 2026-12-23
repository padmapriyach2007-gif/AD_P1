import { ExternalLink, Info } from 'lucide-react';
import type { BloodGroup } from '../../types/bloodlink';

const OFFICIAL_ERAKTKOSH_STOCK_URL =
  'https://eraktkosh.mohfw.gov.in/BLDAHIMS/bloodbank/stockAvailability.cnt';

interface ERaktKoshPortalEmbedProps {
  selectedBloodGroup?: BloodGroup | string;
  selectedComponent?: string;
}

export function ERaktKoshPortalEmbed({
  selectedBloodGroup,
  selectedComponent,
}: ERaktKoshPortalEmbedProps) {
  return (
    <section
      className="ll-stack-sm"
      style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}
    >
      <div
        className="bam-panel"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '1.08rem', color: '#520812' }}>
            eRaktKosh Blood Stock — Official Ministry of Health &amp; Family Welfare Portal
          </h2>
          <p className="ll-muted" style={{ margin: '4px 0 0', fontSize: '0.78rem' }}>
            Live official eRaktKosh Stock Availability page ({OFFICIAL_ERAKTKOSH_STOCK_URL}).
            {selectedBloodGroup && (
              <>
                {' '}
                Your BloodBee selection: <strong>{selectedBloodGroup}</strong>
                {selectedComponent ? ` · ${selectedComponent}` : ''} — select these in the official
                dropdowns below.
              </>
            )}
          </p>
        </div>
        <a
          href={OFFICIAL_ERAKTKOSH_STOCK_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mp-glossy-btn"
          style={{ textDecoration: 'none', whiteSpace: 'nowrap', padding: '10px 18px' }}
        >
          <ExternalLink size={14} /> Open Official eRaktKosh Website
        </a>
      </div>

      <div className="ll-alert-warn" style={{ fontSize: '0.78rem', display: 'flex', gap: 8, alignItems: 'center' }}>
        <Info size={15} style={{ flexShrink: 0 }} />
        <span>
          If your browser blocks cross-origin session cookies or the frame does not load on your network, click{' '}
          <strong>Open Official eRaktKosh Website</strong> above to use the official portal in a new tab, then
          return to this BloodBee tab to submit your blood request.
        </span>
      </div>

      <div
        style={{
          width: '100%',
          borderRadius: 16,
          overflow: 'hidden',
          border: '1.5px solid #fecaca',
          background: '#ffffff',
          boxShadow: '0 8px 24px rgba(139, 16, 28, 0.08)',
        }}
      >
        <iframe
          title="Official eRaktKosh Blood Stock Availability"
          src={OFFICIAL_ERAKTKOSH_STOCK_URL}
          style={{
            width: '100%',
            height: 'calc(100vh - 220px)',
            minHeight: 760,
            border: 'none',
            display: 'block',
          }}
          sandbox="allow-forms allow-scripts allow-same-origin allow-popups"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>
    </section>
  );
}
