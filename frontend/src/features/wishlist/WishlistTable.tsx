/**
 * Wishlist table using the configured-alerts table layout.
 *
 * Columns and cell tokens mirror `ConfiguredAlertsTable` so both cards read as
 * the same surface. Target edits stay canonical strings: the draft value is
 * sent verbatim (or as `null` to clear it) and is never parsed into a number.
 */

import type { Column } from '../../components/DataTable'
import { DataTable } from '../../components/DataTable'
import type { WishlistItem } from './wishlistApi'

export interface WishlistTableProps {
  /** Entries currently stored on the backend. */
  items: WishlistItem[]
  /** In-progress target edits keyed by ticker. */
  drafts: Record<string, string>
  onDraftChange: (ticker: string, value: string) => void
  onSaveTarget: (ticker: string) => void
  onClearTarget: (ticker: string) => void
  onRemove: (ticker: string) => void
  /** Open the analysis card for a ticker. */
  onAnalyze: (ticker: string) => void
}

/** Render one row per entry with the alert table's visual language. */
export function WishlistTable({
  items,
  drafts,
  onDraftChange,
  onSaveTarget,
  onClearTarget,
  onRemove,
  onAnalyze,
}: WishlistTableProps) {
  const columns: Column<WishlistItem>[] = [
    {
      key: 'ticker',
      header: 'Ticker',
      align: 'center',
      render: (item) => (
        <span className="font-bold text-xs text-white font-mono">{item.ticker}</span>
      ),
    },
    {
      key: 'origin',
      header: 'Origen',
      align: 'center',
      render: () => <span className="font-mono text-xs text-[#bcc9cd]">Wishlist</span>,
    },
    {
      key: 'target',
      header: 'Objetivo',
      align: 'center',
      render: (item) => (
        <div className="flex items-center justify-center gap-2">
          <div className="bg-[#1c2028] px-2.5 py-1.5 rounded-lg border border-[#3d494c]/30">
            <input
              id={`wishlist-target-${item.ticker}`}
              aria-label={`Objetivo para ${item.ticker}`}
              type="text"
              inputMode="decimal"
              placeholder="Sin objetivo"
              value={drafts[item.ticker] ?? item.target_price ?? ''}
              onChange={(event) => onDraftChange(item.ticker, event.target.value)}
              className="w-28 bg-transparent text-xs font-mono text-white text-right focus:outline-none placeholder:text-[#869397]"
            />
          </div>
          {item.currency ? (
            <span className="text-[10px] font-mono text-[#869397] uppercase">{item.currency}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Acción',
      align: 'center',
      render: (item) => (
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => onAnalyze(item.ticker)}
            aria-label={`Analyze ${item.ticker}`}
            className="px-2 py-1 text-xs font-mono rounded bg-[#1c2028] text-[#bcc9cd] border border-[#3d494c]/30 hover:text-white"
          >
            Analyze
          </button>
          <button
            type="button"
            onClick={() => onSaveTarget(item.ticker)}
            aria-label={`Save target for ${item.ticker}`}
            className="px-2 py-1 text-xs font-mono rounded bg-[#1c2028] text-[#bcc9cd] border border-[#3d494c]/30 hover:text-white"
          >
            Save target
          </button>
          <button
            type="button"
            onClick={() => onClearTarget(item.ticker)}
            aria-label={`Clear target for ${item.ticker}`}
            className="px-2 py-1 text-xs font-mono rounded bg-[#1c2028] text-[#bcc9cd] border border-[#3d494c]/30 hover:text-white"
          >
            Clear target
          </button>
          <button
            type="button"
            onClick={() => onRemove(item.ticker)}
            aria-label={`Remove ${item.ticker}`}
            className="px-2 py-1 text-xs font-mono rounded bg-[#ff7f8b]/10 text-[#ff7f8b] border border-[#ff7f8b]/30 hover:bg-[#ff7f8b]/20"
          >
            Remove
          </button>
        </div>
      ),
    },
  ]

  return (
    <DataTable
      caption="Wishlist entries"
      columns={columns}
      rows={items}
      getRowKey={(item) => item.ticker}
      emptyMessage="No wishlist entries."
    />
  )
}
