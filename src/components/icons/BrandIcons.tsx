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
          <stop offset="0%" stopColor="#F03545" />
          <stop offset="100%" stopColor="#B81423" />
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

/** White donor person icon combined with a subtle blood-drop symbol for the circular DONOR FAB */
export function DonorFabIcon({ className = '', ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      {/* Person head */}
      <circle cx="17.5" cy="12" r="5" fill="#FFFFFF" />
      {/* Person shoulders / torso */}
      <path
        d="M7.5 29.8C7.5 24.3 11.9 20.2 17.5 20.2C20.5 20.2 23.1 21.4 24.9 23.3C23.1 24.9 22 27.1 22 29.5C22 30.3 22.1 31.1 22.3 31.8H9.5C8.4 31.8 7.5 30.9 7.5 29.8Z"
        fill="#FFFFFF"
      />
      {/* Subtle blood drop accent badge */}
      <path
        d="M29.4 17.6C29.4 17.6 24.2 23.9 24.2 27.4C24.2 30.3 26.5 32.6 29.4 32.6C32.3 32.6 34.6 30.3 34.6 27.4C34.6 23.9 29.4 17.6 29.4 17.6Z"
        fill="#FFFFFF"
        fillOpacity="0.96"
        stroke="#D92332"
        strokeWidth="1.4"
      />
      {/* Tiny inner highlight / cross on drop */}
      <path
        d="M29.4 25.1V29.3M27.3 27.2H31.5"
        stroke="#D92332"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  );
}
