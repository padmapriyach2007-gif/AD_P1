import { useMemo } from 'react';

interface QrBadgeProps {
  value: string;
  size?: number;
  label?: string;
}

function hashString(input: string): number[] {
  const bytes: number[] = [];
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
    bytes.push((h >>> 0) % 256);
  }
  return bytes;
}

/**
 * Compact deterministic SVG verification QR-style matrix badge for Donor IDs and
 * Campaign sharing cards. Clearly paired with a machine-readable verification code
 * (not a substitute for clinical blood typing or medical screening).
 */
export function QrBadge({ value, size = 112, label }: QrBadgeProps) {
  const cells = useMemo(() => {
    const dim = 21;
    const grid: boolean[][] = Array.from({ length: dim }, () => Array(dim).fill(false));

    const drawFinder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r += 1) {
        for (let c = 0; c < 7; c += 1) {
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[r0 + r][c0 + c] = border || center;
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, dim - 7);
    drawFinder(dim - 7, 0);

    const seed = hashString(value || 'LIFELINK360');
    let k = 0;
    for (let r = 0; r < dim; r += 1) {
      for (let c = 0; c < dim; c += 1) {
        const inFinder =
          (r < 8 && c < 8) || (r < 8 && c >= dim - 8) || (r >= dim - 8 && c < 8);
        if (inFinder) continue;
        const b = seed[k % seed.length];
        grid[r][c] = ((b >> (k % 7)) & 1) === 1;
        k += 1;
      }
    }
    return grid;
  }, [value]);

  const dim = cells.length;
  return (
    <div className="ll-qr-card">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${dim + 2} ${dim + 2}`}
        role="img"
        aria-label={label || `Verification code ${value}`}
        style={{ background: '#ffffff', borderRadius: 10, border: '1px solid #e2e8f0' }}
      >
        <rect x="0" y="0" width={dim + 2} height={dim + 2} fill="#ffffff" />
        {cells.map((row, r) =>
          row.map((on, c) =>
            on ? (
              <rect
                key={`${r}-${c}`}
                x={c + 1}
                y={r + 1}
                width={1}
                height={1}
                fill="#172554"
              />
            ) : null,
          ),
        )}
      </svg>
      {label && <span className="ll-qr-label">{label}</span>}
    </div>
  );
}
