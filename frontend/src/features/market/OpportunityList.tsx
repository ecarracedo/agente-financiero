/**
 * Derived opportunities: the technical signals reported by the analysis API.
 */

/** Human-readable labels for the known backend signal codes. */
const SIGNAL_LABELS: Record<string, string> = {
  NEAR_52_WEEK_LOW: 'Near 52-week low',
  NEAR_52_WEEK_HIGH: 'Near 52-week high',
  BELOW_200_DAY_AVERAGE: 'Below 200-day average',
  ABOVE_200_DAY_AVERAGE: 'Above 200-day average',
}

export interface OpportunityListProps {
  /** Raw signal codes from `MarketAnalysisResponse.signals`. */
  signals: string[]
}

/**
 * Render analysis signals as a labeled list.
 *
 * This is a light, frontend-only interpretation of the backend signals: new
 * codes stay visible with their raw value instead of being dropped.
 */
export function OpportunityList({ signals }: OpportunityListProps) {
  return (
    <section aria-labelledby="opportunities-heading" className="flex flex-col gap-2">
      <h3
        id="opportunities-heading"
        className="text-[10px] font-mono uppercase tracking-wider text-[#869397]"
      >
        Opportunities
      </h3>

      {signals.length === 0 ? (
        <p className="text-xs font-mono text-[#869397]">No opportunities detected.</p>
      ) : (
        <ul aria-label="Opportunities" className="flex flex-col gap-1.5">
          {signals.map((signal) => (
            <li
              key={signal}
              className="flex items-center gap-2 text-xs font-mono text-[#bcc9cd]"
            >
              <span
                aria-hidden="true"
                className="material-symbols-outlined text-[16px] text-[#4cd7f6]"
              >
                insights
              </span>
              {SIGNAL_LABELS[signal] ?? signal}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
