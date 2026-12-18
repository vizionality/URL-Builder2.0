// The VizionIQ mark: an eye made of an upper lid, a diamond pupil and a V.
// Drawn on a 1932 unit square so every size stays sharp.

export const MARK_VIEWBOX = "0 0 1932 1932";
export const MARK_MINT = "#12B795";
export const MARK_RADIUS = 400;
export const MARK_PATHS = [
  "M218 805A971 971 0 0 1 1714 805L1588 910A807 807 0 0 0 344 910Z",
  "M445 1033L548 930L966 1348L1384 930L1487 1033L966 1554Z",
  "M966 717L1161 912L966 1107L771 912Z",
];

// The round-joined outline softens every corner a little, as in the artwork.
export const MARK_STROKE = 22;

type Props = { className?: string };

export function LogoMark({ className = "h-9 w-9" }: Props) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={`block shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <rect width="1932" height="1932" rx={MARK_RADIUS} fill={MARK_MINT} />
      <g fill="#fff" stroke="#fff" strokeWidth={MARK_STROKE} strokeLinejoin="round">
        {MARK_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
