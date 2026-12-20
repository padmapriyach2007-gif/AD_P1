/**
 * Ultra-subtle, static enterprise healthcare backdrop:
 * - Clean #FAFAFC off-white canvas
 * - Whisper-soft top-corner crimson & blush radial lighting
 * - Minimal microscopic blood-cell ring pattern in outer corners (no cartoon drops, no floating motion)
 */
export function BloodThemeBackdrop() {
  return (
    <div className="blood-backdrop" aria-hidden="true">
      <svg className="blood-corner-pattern" viewBox="0 0 600 400" fill="none">
        <circle cx="520" cy="60" r="160" stroke="#C8102E" strokeOpacity="0.035" strokeWidth="1.2" />
        <circle cx="520" cy="60" r="105" stroke="#F4A6B5" strokeOpacity="0.09" strokeWidth="1" />
        <circle cx="430" cy="145" r="44" stroke="#C8102E" strokeOpacity="0.03" strokeWidth="1" />
        <circle cx="430" cy="145" r="18" fill="#F4A6B5" fillOpacity="0.05" />
      </svg>
    </div>
  );
}
