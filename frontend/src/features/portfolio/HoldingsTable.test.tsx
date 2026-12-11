import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'

import type { PortfolioPosition } from '../../api/client'
import { analysisAAPL, unknownAnalysis } from '../../mocks/fixtures'
import { server } from '../../../tests/setup'
import { renderWithRouter } from '../../../tests/render'

/**
 * A position whose ticker no longer quotes, e.g. a matured letra.
 *
 * The analysis endpoint answers, but with `current_price: null`, which is what
 * the backend returns once a symbol stops trading.
 */
const expiredPosition: PortfolioPosition = {
  ticker: 'ZZZZ',
  broker: 'ECO',
  category: 'Letras',
  quantity: '100',
  average_price: '95.50',
  currency: 'ARS',
}

/** Route the MSW handlers to a portfolio holding one expired ticker. */
function serveExpiredPosition(onPost?: (body: Record<string, unknown>) => void) {
  server.use(
    http.get('*/api/v1/portfolio', () => HttpResponse.json([expiredPosition])),
    http.get('*/api/v1/analysis/:ticker', () => HttpResponse.json(unknownAnalysis)),
    http.post('*/api/v1/transactions', async ({ request }) => {
      onPost?.((await request.json()) as Record<string, unknown>)
      return HttpResponse.json(null, { status: 201 })
    }),
  )
}

/** Find the holdings row for the expired ticker. */
async function expiredRow() {
  const cell = await screen.findByRole('cell', { name: 'ZZZZ' })
  return within(cell.closest('tr') as HTMLElement)
}

/** Wait for the quote to settle as unknown and click Vender to open the manual form. */
async function openManualSell(row: ReturnType<typeof within>) {
  const sell = row.getByRole('button', { name: 'Vender' })
  await waitFor(() => expect(sell).toBeEnabled())
  fireEvent.click(sell)
  return row.getByLabelText('Precio de venta de ZZZZ')
}

describe('HoldingsTable', () => {
  it('offers a manual price when the ticker has no quote', async () => {
    serveExpiredPosition()

    renderWithRouter({ initialEntries: ['/portfolio'] })

    const row = await expiredRow()
    const priceInput = await openManualSell(row)
    expect(priceInput).toBeInTheDocument()
  })

  it('records a sale at the typed price so the position can be closed', async () => {
    let posted: Record<string, unknown> | null = null
    serveExpiredPosition((body) => {
      posted = body
    })

    renderWithRouter({ initialEntries: ['/portfolio'] })

    const row = await expiredRow()
    const priceInput = await openManualSell(row)
    fireEvent.change(priceInput, {
      target: { value: '100' },
    })
    fireEvent.click(row.getByRole('button', { name: 'Vender' }))

    await waitFor(() => expect(posted).not.toBeNull())
    expect(posted).toMatchObject({
      ticker: 'ZZZZ',
      broker: 'ECO',
      category: 'Letras',
      operation_type: 'SELL',
      quantity: '100',
      unit_price: '100',
      currency: 'ARS',
    })
  })

  it('rejects a non-positive price without calling the API', async () => {
    let posted = false
    serveExpiredPosition(() => {
      posted = true
    })

    renderWithRouter({ initialEntries: ['/portfolio'] })

    const row = await expiredRow()
    const priceInput = await openManualSell(row)
    fireEvent.change(priceInput, {
      target: { value: '0' },
    })
    fireEvent.click(row.getByRole('button', { name: 'Vender' }))

    expect(await row.findByRole('alert')).toHaveTextContent('Precio inválido')
    expect(posted).toBe(false)
  })

  it('keeps every sell locked showing Eliminando until the sold position is gone', async () => {
    const aapl: PortfolioPosition = {
      ticker: 'AAPL', broker: 'ECO', category: 'Acciones',
      quantity: '10', average_price: '150.25', currency: 'USD',
    }
    const msft: PortfolioPosition = {
      ticker: 'MSFT', broker: 'ECO', category: 'Acciones',
      quantity: '5', average_price: '280.00', currency: 'USD',
    }
    let portfolioFetchCount = 0
    let releasePost: (() => void) | null = null
    let releaseRefetch: (() => void) | null = null
    server.use(
      http.get('*/api/v1/portfolio', async () => {
        portfolioFetchCount++
        if (portfolioFetchCount === 1) return HttpResponse.json([aapl, msft])
        await new Promise<void>((resolve) => {
          releaseRefetch = resolve
        })
        return HttpResponse.json([msft])
      }),
      http.post('*/api/v1/transactions', async () => {
        await new Promise<void>((resolve) => {
          releasePost = resolve
        })
        return HttpResponse.json(null, { status: 201 })
      }),
    )

    renderWithRouter({ initialEntries: ['/portfolio'] })

    const aaplCell = await screen.findByRole('cell', { name: 'AAPL' })
    const aaplRow = within(aaplCell.closest('tr') as HTMLElement)
    const msftCell = await screen.findByRole('cell', { name: 'MSFT' })
    const msftRow = within(msftCell.closest('tr') as HTMLElement)
    await waitFor(() => expect(aaplRow.getByRole('button', { name: 'Vender' })).toBeEnabled())
    await waitFor(() => expect(msftRow.getByRole('button', { name: 'Vender' })).toBeEnabled())

    fireEvent.click(aaplRow.getByRole('button', { name: 'Vender' }))

    // Pause state on the sold row, and no other sale can start meanwhile.
    const selling = await aaplRow.findByRole('button', { name: /eliminando/i })
    expect(selling).toBeDisabled()
    expect(msftRow.getByRole('button', { name: 'Vender' })).toBeDisabled()

    // Even after the POST answers, the lock holds until the refetch that
    // removes the row has landed.
    await waitFor(() => expect(releasePost).not.toBeNull())
    await act(async () => {
      releasePost?.()
    })
    await waitFor(() => expect(releaseRefetch).not.toBeNull())
    // The row (now labelled by its alias display name) is still mounted,
    // paused in Eliminando, until the refetch lands.
    expect(aaplRow.getByRole('button', { name: /eliminando/i })).toBeDisabled()
    expect(msftRow.getByRole('button', { name: 'Vender' })).toBeDisabled()

    await act(async () => {
      releaseRefetch?.()
    })
    await waitFor(() => {
      expect(screen.queryByText(/Allaria Diversificado/)).not.toBeInTheDocument()
    })
    const msftCellAfter = await screen.findByRole('cell', { name: 'MSFT' })
    const msftRowAfter = within(msftCellAfter.closest('tr') as HTMLElement)
    await waitFor(() => expect(msftRowAfter.getByRole('button', { name: 'Vender' })).toBeEnabled())
  })

  it('shows the held amount instead of the whole-coin price for fractional positions', async () => {
    const fractional: PortfolioPosition = {
      ticker: 'BTC-ARS',
      broker: 'BINANCE',
      category: 'Cripto',
      quantity: '0.5',
      average_price: '200',
      currency: 'ARS',
    }
    server.use(
      http.get('*/api/v1/portfolio', () => HttpResponse.json([fractional])),
      http.get('*/api/v1/analysis/:ticker', () =>
        HttpResponse.json({
          ...analysisAAPL,
          ticker: 'BTC-ARS',
          current_price: '300',
          currency: 'ARS',
        }),
      ),
    )

    renderWithRouter({ initialEntries: ['/portfolio'] })

    const cell = await screen.findByRole('cell', { name: 'BTC-ARS' })
    const row = within(cell.closest('tr') as HTMLElement)

    // Ponderado 200 × 0.5 and Actual 300 × 0.5: the value of the fraction
    // held, not the price of one whole coin.
    expect(await row.findByRole('cell', { name: '$ 100,00' })).toBeInTheDocument()
    expect(await row.findByRole('cell', { name: '$ 150,00' })).toBeInTheDocument()
  })
})
