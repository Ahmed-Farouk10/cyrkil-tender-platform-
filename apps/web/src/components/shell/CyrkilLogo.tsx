"use client";

interface CyrkilLogoProps {
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASS: Record<NonNullable<CyrkilLogoProps["size"]>, string> = {
  sm: "h-7 w-7",
  md: "h-9 w-9",
  lg: "h-11 w-11",
};

export function CyrkilLogo({ size = "md" }: CyrkilLogoProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={SIZE_CLASS[size]}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="cyrkil-ring" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00f2fe" />
          <stop offset="55%" stopColor="#2f6bff" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="11"
        fill="#0e131f"
        stroke="url(#cyrkil-ring)"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      <circle
        cx="20"
        cy="20"
        r="11.5"
        stroke="url(#cyrkil-ring)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray="54 18"
      />
      <ellipse
        cx="20"
        cy="20"
        rx="11.5"
        ry="5.2"
        transform="rotate(-24 20 20)"
        stroke="#00f2fe"
        strokeOpacity="0.65"
        strokeWidth="1.2"
      />
      <circle cx="20" cy="20" r="3" fill="#00f2fe" />
      <circle cx="28.5" cy="13.5" r="1.8" fill="#c9a04a" />
    </svg>
  );
}
