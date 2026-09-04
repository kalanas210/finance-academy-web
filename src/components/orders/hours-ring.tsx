/**
 * The shared hours-tracking ring: student, teacher and admin all mount the
 * same component against the same `HoursSummary` shape
 * (`src/lib/order-queries.ts`), so all three read one breakdown of one total
 * rather than three renderings that could quietly drift apart.
 *
 * Pure presentation, no data fetching: every caller already has the numbers
 * (`hoursSummaryForOrder` plus the order's own `hoursPurchased`) before this
 * mounts. Server-renderable - no client state, no interaction - so it costs
 * nothing to drop into a server component page.
 */

export type HoursRingProps = {
  held: number;
  booked: number;
  completed: number;
  available: number;
  totalHours: number;
};

const SIZE = 132;
const STROKE = 14;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/* Pine for what already happened, brand for what is locked in, accent
   (lemon) for what is only tentatively held, a quiet line tint for what is
   still unspent. No red anywhere - this is the same "no alarm colour"
   reasoning `Notice` in `src/components/ui/panel.tsx` already states for a
   site built for schoolchildren and their parents. */
const SEGMENTS: { key: keyof Omit<HoursRingProps, "totalHours">; label: string; color: string }[] = [
  { key: "completed", label: "Completed", color: "var(--color-brand-700, #235539)" },
  { key: "booked", label: "Booked", color: "var(--color-brand-400, #55a473)" },
  { key: "held", label: "Held", color: "var(--color-accent-400, #f0d321)" },
  { key: "available", label: "Available", color: "var(--color-line-strong, #d4cfb7)" },
];

export function HoursRing(props: HoursRingProps) {
  const total = Math.max(props.totalHours, props.held + props.booked + props.completed + props.available, 0.0001);

  const lengths = SEGMENTS.map((segment) => (Math.max(props[segment.key], 0) / total) * CIRCUMFERENCE);
  const arcs = SEGMENTS.map((segment, index) => {
    const length = lengths[index];
    const dashOffset = -lengths.slice(0, index).reduce((sum, value) => sum + value, 0);
    return {
      ...segment,
      value: Math.max(props[segment.key], 0),
      dashArray: `${length} ${CIRCUMFERENCE - length}`,
      dashOffset,
    };
  });

  const usedHours = props.held + props.booked + props.completed;

  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        width={SIZE}
        height={SIZE}
        role="img"
        aria-label={`${usedHours} of ${props.totalHours} purchased hours used`}
        className="shrink-0 -rotate-90"
      >
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          stroke="var(--color-canvas-2, #f3f1e2)"
          strokeWidth={STROKE}
        />
        {arcs
          .filter((arc) => arc.value > 0)
          .map((arc) => (
            <circle
              key={arc.key}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={arc.color}
              strokeWidth={STROKE}
              strokeDasharray={arc.dashArray}
              strokeDashoffset={arc.dashOffset}
              strokeLinecap="butt"
            />
          ))}
        <text
          x={SIZE / 2}
          y={SIZE / 2}
          textAnchor="middle"
          dominantBaseline="central"
          transform={`rotate(90 ${SIZE / 2} ${SIZE / 2})`}
          className="fill-ink-900 text-[1.375rem] font-semibold"
        >
          {props.available}
        </text>
      </svg>

      <ul className="grid gap-2">
        {SEGMENTS.map((segment) => (
          <li key={segment.key} className="flex items-center gap-2.5 text-[0.85rem] text-ink-700">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-full"
              style={{ background: segment.color }}
            />
            <span className="font-semibold text-ink-900">{props[segment.key]}</span>
            <span>{segment.label}</span>
          </li>
        ))}
        <li className="mt-1 text-[0.8rem] text-ink-400">{props.totalHours} hours purchased in total</li>
      </ul>
    </div>
  );
}
