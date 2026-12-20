/**
 * Subtle, non-interactive blood donation ambient background layer:
 * - Soft flowing crimson/rose liquid curves
 * - Abstract floating blood-drop silhouettes
 * - Biconcave red blood cell outlines
 * Respects prefers-reduced-motion and stays strictly behind all UI & maps.
 */
export function BloodThemeBackdrop() {
  return (
    <div className="blood-backdrop" aria-hidden="true">
      <div className="blood-aurora" />

      {/* Flowing liquid-inspired top-right curve */}
      <svg
        className="blood-wave blood-wave-top"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        fill="none"
      >
        <path
          d="M0,128 C240,210 460,24 760,96 C1060,168 1240,42 1440,86 L1440,0 L0,0 Z"
          fill="url(#bl-wave-grad-1)"
        />
        <path
          d="M0,64 C320,148 560,10 880,74 C1180,134 1310,32 1440,56 L1440,0 L0,0 Z"
          fill="url(#bl-wave-grad-2)"
        />
        <defs>
          <linearGradient id="bl-wave-grad-1" x1="0" y1="0" x2="1440" y2="180" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#DC143C" stopOpacity="0.06" />
            <stop offset="50%" stopColor="#FF4D6D" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#8B0000" stopOpacity="0.05" />
          </linearGradient>
          <linearGradient id="bl-wave-grad-2" x1="1440" y1="0" x2="0" y2="140" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#DC143C" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#FFE0E5" stopOpacity="0.22" />
          </linearGradient>
        </defs>
      </svg>

      {/* Flowing liquid-inspired bottom curve */}
      <svg
        className="blood-wave blood-wave-bottom"
        viewBox="0 0 1440 240"
        preserveAspectRatio="none"
        fill="none"
      >
        <path
          d="M0,150 C260,70 520,210 820,132 C1100,60 1280,168 1440,120 L1440,240 L0,240 Z"
          fill="url(#bl-wave-grad-3)"
        />
        <defs>
          <linearGradient id="bl-wave-grad-3" x1="0" y1="240" x2="1440" y2="80" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8B0000" stopOpacity="0.055" />
            <stop offset="55%" stopColor="#FF4D6D" stopOpacity="0.075" />
            <stop offset="100%" stopColor="#DC143C" stopOpacity="0.045" />
          </linearGradient>
        </defs>
      </svg>

      {/* Subtle floating abstract blood drops & red blood cells */}
      <svg className="blood-float bf-drop-1" viewBox="0 0 48 60" fill="none">
        <path
          d="M24 3 C24 3 5 24 5 37 C5 47.5 13.5 56 24 56 C34.5 56 43 47.5 43 37 C43 24 24 3 24 3 Z"
          fill="#DC143C"
          fillOpacity="0.07"
          stroke="#DC143C"
          strokeOpacity="0.14"
          strokeWidth="1.5"
        />
        <ellipse cx="17" cy="31" rx="3.2" ry="6.2" transform="rotate(24 17 31)" fill="#FFFFFF" fillOpacity="0.45" />
      </svg>

      <svg className="blood-float bf-cell-1" viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="32" r="26" fill="#FF4D6D" fillOpacity="0.08" stroke="#DC143C" strokeOpacity="0.14" strokeWidth="1.5" />
        <circle cx="32" cy="32" r="14" fill="#8B0000" fillOpacity="0.06" />
        <circle cx="32" cy="32" r="8" fill="#FFFFFF" fillOpacity="0.28" />
      </svg>

      <svg className="blood-float bf-cell-2" viewBox="0 0 64 64" fill="none">
        <ellipse cx="32" cy="32" rx="26" ry="20" transform="rotate(-18 32 32)" fill="#DC143C" fillOpacity="0.06" stroke="#FF4D6D" strokeOpacity="0.16" strokeWidth="1.5" />
        <ellipse cx="32" cy="32" rx="13" ry="9" transform="rotate(-18 32 32)" fill="#8B0000" fillOpacity="0.05" />
      </svg>

      <svg className="blood-float bf-drop-2" viewBox="0 0 48 60" fill="none">
        <path
          d="M24 3 C24 3 6 24 6 37 C6 47 14 55 24 55 C34 55 42 47 42 37 C42 24 24 3 24 3 Z"
          fill="#FF4D6D"
          fillOpacity="0.08"
          stroke="#8B0000"
          strokeOpacity="0.12"
          strokeWidth="1.4"
        />
      </svg>

      <svg className="blood-float bf-cell-3" viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="32" r="22" fill="#8B0000" fillOpacity="0.045" stroke="#DC143C" strokeOpacity="0.12" strokeWidth="1.4" />
        <circle cx="32" cy="32" r="11" fill="#FF4D6D" fillOpacity="0.06" />
      </svg>
    </div>
  );
}
