/**
 * The UBOS logo, "Signal Wave": two nested U-shaped waves with a saffron dot.
 * One source for every screen (website, app, Platform Console), so the mark never drifts.
 *
 * Tones:
 *  - auto:  follows the theme (green + saffron on light, mint + amber in dark mode), via --brand and --accent
 *  - light: always green #0f5c4c + saffron #e8891c (light backgrounds, e.g. the public website)
 *  - dark:  always mint #4cc9a4 + amber #f3a640 (dark backgrounds, e.g. the sidebar)
 *  - white: white waves + amber #f6b04a dot (on a green tile, like the app icon)
 */
export type LogoTone = 'auto' | 'light' | 'dark' | 'white';

export const LOGO_COLORS = {
  green: '#0f5c4c',
  saffron: '#e8891c',
  ink: '#13241f',
  paper: '#f7f4ee',
  mint: '#4cc9a4',
  amber: '#f3a640',
  iconDot: '#f6b04a',
} as const;

const TONES: Record<LogoTone, [wave: string, dot: string]> = {
  auto: ['var(--brand, #0f5c4c)', 'var(--accent, #e8891c)'],
  light: [LOGO_COLORS.green, LOGO_COLORS.saffron],
  dark: [LOGO_COLORS.mint, LOGO_COLORS.amber],
  white: ['#ffffff', LOGO_COLORS.iconDot],
};

/** The mark alone (square, 100x100 artboard). Decorative unless a title is given. */
export function LogoMark({ tone = 'auto', size = 32, title, className }: { tone?: LogoTone; size?: number; title?: string; className?: string }) {
  const [wave, dot] = TONES[tone];
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title} focusable="false">
      <g fill="none" stroke={wave} strokeWidth={9} strokeLinecap="round">
        <path d="M33 30V52A17 17 0 0 0 67 52V30" />
        <path d="M14 36V52A36 36 0 0 0 86 52V12" />
      </g>
      <circle cx="50" cy="46" r="6.5" fill={dot} />
    </svg>
  );
}

/** Mark + "UBOS" wordmark (Inter Bold). `label` replaces the word, e.g. "Platform Console". */
export function Logo({ tone = 'auto', size = 32, label = 'UBOS', className }: { tone?: LogoTone; size?: number; label?: string; className?: string }) {
  return (
    <span className={`ubos-logo${className ? ` ${className}` : ''}`}>
      <LogoMark tone={tone} size={size} className="logo" />
      <span className="ubos-word">{label}</span>
    </span>
  );
}
