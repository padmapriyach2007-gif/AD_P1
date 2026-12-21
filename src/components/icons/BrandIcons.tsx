import type { SVGProps } from 'react';

export function BloodDropLogo({ className = '', ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <defs>
        <linearGradient id="bloodlink-logo-grad" x1="6" y1="3" x2="30" y2="33" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF4D6D" />
          <stop offset="55%" stopColor="#DC143C" />
          <stop offset="100%" stopColor="#8B0000" />
        </linearGradient>
      </defs>
      <path
        d="M18 3.2C18 3.2 7.5 15.1 7.5 22.3C7.5 28.2 12.2 32.8 18 32.8C23.8 32.8 28.5 28.2 28.5 22.3C28.5 15.1 18 3.2 18 3.2Z"
        fill="url(#bloodlink-logo-grad)"
      />
      <path
        d="M11.6 22.2H14.5L16.3 18.2L19.1 25.4L21.3 20.6L22.7 22.2H24.6"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse cx="14.2" cy="14.4" rx="1.6" ry="2.6" transform="rotate(28 14.2 14.4)" fill="#FFFFFF" fillOpacity="0.28" />
    </svg>
  );
}

/** White donor silhouette with heart on chest + white blood drop with medical cross (matches uploaded badge) */
export function DonorFabIcon({ className = '', ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      {/* Person head */}
      <circle cx="25.5" cy="18.5" r="8.2" fill="#FFFFFF" />
      {/* Person shoulders / torso */}
      <path
        d="M10.5 47.2C10.5 36.8 17.2 29.8 25.5 29.8C32.4 29.8 38.2 34.4 39.8 41.2C38.4 43.2 37.6 45.4 37.6 47.6C37.6 48.2 37.6 48.8 37.7 49.2H13.8C12 49.2 10.5 48.3 10.5 47.2Z"
        fill="#FFFFFF"
      />
      {/* Heart on chest */}
      <path
        d="M25.5 44.5C25.5 44.5 20.4 41.2 20.4 37.8C20.4 36.1 21.8 34.8 23.4 34.8C24.4 34.8 25.1 35.3 25.5 36C25.9 35.3 26.6 34.8 27.6 34.8C29.2 34.8 30.6 36.1 30.6 37.8C30.6 41.2 25.5 44.5 25.5 44.5Z"
        fill="#DC143C"
      />
      {/* White blood drop */}
      <path
        d="M46.2 23.2C46.2 23.2 37.2 34.5 37.2 40.7C37.2 45.8 41.2 49.8 46.2 49.8C51.2 49.8 55.2 45.8 55.2 40.7C55.2 34.5 46.2 23.2 46.2 23.2Z"
        fill="#FFFFFF"
        stroke="#DC143C"
        strokeWidth="1.2"
      />
      {/* Medical cross inside blood drop */}
      <path
        d="M46.2 35.8V44.4M41.9 40.1H50.5"
        stroke="#DC143C"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Subtle drop highlight curve */}
      <path
        d="M40.6 41.8C40.9 44.2 42.3 46 44.3 46.6"
        stroke="#DC143C"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}
