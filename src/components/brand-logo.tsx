/* ============================================================
 * brand-logo.tsx — Logo & Monogram Resmi NetSim ("N" Topology)
 * Obsidian rounded-squircle + N-routing path neon #C3F400 + packet node #6FFBBE
 * ============================================================ */

export function NetSimMark({
  size = 32,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="#0E1319" stroke="#2B3544" strokeWidth="1.5" />
      <path d="M11 11H29M11 29H29" stroke="#2D3B4E" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="2.5 3" />
      <path d="M11 11L29 11" stroke="#4AA8E8" strokeOpacity="0.35" strokeWidth="1.2" strokeLinecap="round" />
      <path
        d="M11 29V11L29 29V11"
        stroke="#C3F400"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="11" cy="29" r="2.7" fill="#C3F400" />
      <circle cx="11" cy="11" r="2.7" fill="#C3F400" />
      <circle cx="29" cy="29" r="2.7" fill="#C3F400" />
      <circle cx="29" cy="11" r="2.7" fill="#C3F400" />
      <circle cx="20" cy="20" r="3" fill="#6FFBBE" stroke="#0E1319" strokeWidth="1.4" />
    </svg>
  );
}

const SIZE_MAP = {
  sm: { mark: 26, title: "text-[17px]", sub: "text-[10.5px]", gap: "gap-2" },
  md: { mark: 34, title: "text-[19px]", sub: "text-[11.5px]", gap: "gap-2.5" },
  lg: { mark: 42, title: "text-[23px]", sub: "text-[12.5px]", gap: "gap-3" },
} as const;

export function NetSimLogo({
  size = "md",
  showWordmark = true,
  subtitle,
  className = "",
}: {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  subtitle?: string;
  className?: string;
}) {
  const cfg = SIZE_MAP[size];
  return (
    <span className={`inline-flex items-center ${cfg.gap} select-none ${className}`}>
      <NetSimMark size={cfg.mark} className="shrink-0" />
      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span className={`${cfg.title} font-bold tracking-[-0.03em] text-primary`}>
            Net<span className="text-neon">Sim</span>
          </span>
          {subtitle && (
            <span className={`${cfg.sub} text-secondary font-medium mt-0.5`}>{subtitle}</span>
          )}
        </span>
      )}
    </span>
  );
}
