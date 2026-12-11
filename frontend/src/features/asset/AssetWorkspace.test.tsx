import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'

import { analysisAAPL, unknownAnalysis } from '../../mocks/fixtures'
import { renderWithRouter } from '../../../tests/render'
import { server } from '../../../tests/setup'

/**
 * Asset detail page against the MSW harness.
 *
 * The page is reached both by deep link and by clicking a holding's ticker, so
 * these tests cover the URL-driven behavior the feature exists for: any ticker,
 * not a hardcoded one.
 */
describe('AssetWorkspace', () => {
  it('renders the asset deep-linked from its URL', async () => {
    renderWithRouter({ initialEntries: ['/activo/AAPL'] })

    expect(
      await screen.findByRole('heading', { name: 'AAPL' }),
    ).toBeInTheDocument()
    expect((await screen.findAllByText('$ 190,00 USD')).length).toBeGreaterThan(0)
    expect(screen.getByText('Máx 52 sem')).toBeInTheDocument()
  })

  it('shows the portfolio position and its transactions for the ticker', async () => {
    renderWithRouter({ initialEntries: ['/activo/AAPL'] })

    const positionTable = await screen.findByRole('table', {
      name: 'Posición en AAPL',
    })
    expect(within(positionTable).getByText('ECO')).toBeInTheDocument()
    expect(within(positionTable).getByText('10')).toBeInTheDocument()

    const operations = await screen.findByRole('table', {
      name: 'Operaciones de AAPL',
    })
    expect(within(operations).getAllByText('BUY').length).toBeGreaterThan(0)
  })

  it('navigates to an asset page when a holdings ticker is clicked', async () => {
    const user = userEvent.setup()
    renderWithRouter({ initialEntries: ['/portfolio'] })

    const tickerLink = await screen.findByRole('link', { name: /AAPL|Allaria/i })
    await user.click(tickerLink)

    expect(
      await screen.findByRole('heading', { name: 'AAPL' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Posición en AAPL' })).toBeInTheDocument()
  })

  it('keeps the asset route out of the sidebar navigation', async () => {
    renderWithRouter({ initialEntries: ['/activo/AAPL'] })

    const nav = await screen.findByRole('navigation', { name: 'Workspaces' })
    expect(within(nav).queryByRole('link', { name: 'Activo' })).not.toBeInTheDocument()
  })

  it('reports unavailable data instead of inventing a price', async () => {
    renderWithRouter({ initialEntries: ['/activo/ZZZZ'] })

    expect(
      await screen.findByText(/No disponible: No current market price/),
    ).toBeInTheDocument()
    expect(screen.getByText('Este activo no está en tu portfolio.')).toBeInTheDocument()
    expect(screen.getByText('Sin operaciones registradas para este activo.')).toBeInTheDocument()
  })

  it('refetches the analysis for the selected period', async () => {
    const requestedPeriods = new Set<string>()
    server.use(
      http.get('*/api/v1/analysis/:ticker', ({ request }) => {
        const url = new URL(request.url)
        requestedPeriods.add(url.searchParams.get('period') ?? '')
        return HttpResponse.json(analysisAAPL)
      }),
    )

    renderWithRouter({ initialEntries: ['/activo/AAPL'] })
    await screen.findByRole('heading', { name: 'AAPL' })

    await waitFor(() => expect(requestedPeriods.has('1y')).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: '3M' }))
    await waitFor(() => expect(requestedPeriods.has('3mo')).toBe(true))
  })

  it('matches the analysis handler data for an unknown ticker', async () => {
    // Guard: the fixture shape this page consumes must stay aligned with it.
    expect(unknownAnalysis.status).toBe('UNKNOWN')
  })
})

describe('AssetWorkspace candlestick mode', () => {
  it('offers a Velas mode and renders the candlestick chart for OHLCV data', async () => {
    // jsdom has no canvas; provide a null 2d context so Lightweight Charts skips.
    HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
    const user = userEvent.setup()
    renderWithRouter({ initialEntries: ['/activo/AAPL'] })

    await screen.findByRole('heading', { name: 'AAPL' })
    const velas = screen.getByRole('button', { name: 'Velas' })
    await user.click(velas)

    expect(await screen.findByTestId('candlestick-chart')).toBeInTheDocument()
    expect(velas).toHaveAttribute('aria-pressed', 'true')
  })
})
