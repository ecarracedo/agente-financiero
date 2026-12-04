import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../api/http'
import { WishlistWorkspace } from './WishlistWorkspace'
import { wishlistApi } from './wishlistApi'

vi.mock('./wishlistApi', () => ({
  wishlistApi: {
    list: vi.fn(),
    add: vi.fn(),
    setTarget: vi.fn(),
    remove: vi.fn(),
  },
}))

describe('WishlistWorkspace', () => {
  afterEach(() => {
    vi.resetAllMocks()
  })

  it('uses the alert-center layout with a search-backed add card and an entries card', async () => {
    vi.mocked(wishlistApi.list).mockResolvedValue([])

    render(<WishlistWorkspace />)

    expect(screen.getByRole('heading', { name: 'Centro de Wishlist' })).toBeInTheDocument()
    expect(screen.getByLabelText('Buscar activo')).toBeInTheDocument()
    expect(screen.getByLabelText('Buscar activo')).toHaveAttribute('placeholder', '')
    expect(screen.getByRole('button', { name: 'Agregar activo' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Activos en Wishlist' })).toBeInTheDocument()
  })

  it('lists entries with their target price in the objective input', async () => {
    vi.mocked(wishlistApi.list).mockResolvedValue([
      { ticker: 'AAPL', target_price: '140.00' },
      { ticker: 'MSFT', target_price: null },
    ])

    render(<WishlistWorkspace />)

    expect(await screen.findByText('AAPL')).toBeInTheDocument()
    expect(screen.getByText('MSFT')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Objetivo para AAPL' })).toHaveValue('140.00')
    expect(screen.getByRole('textbox', { name: 'Objetivo para MSFT' })).toHaveValue('')
    expect(screen.getByRole('textbox', { name: 'Objetivo para MSFT' })).toHaveAttribute(
      'placeholder',
      'Sin objetivo',
    )
  })

  it('uses the configured-alerts table layout with an explicit wishlist origin', async () => {
    vi.mocked(wishlistApi.list).mockResolvedValue([
      { ticker: 'AAPL', target_price: '140.00', alert_intent: 'BUY', currency: 'USD' },
    ])

    render(<WishlistWorkspace />)

    const table = await screen.findByRole('table', { name: 'Wishlist entries' })
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(
      ['Ticker', 'Origen', 'Objetivo', 'Acción'],
    )
    expect(within(table).getByText('Wishlist')).toBeInTheDocument()
    expect(within(table).getByRole('textbox', { name: 'Objetivo para AAPL' })).toHaveValue('140.00')
    expect(within(table).queryByText('Compra')).not.toBeInTheDocument()
  })

  it('adds a ticker and refreshes the list', async () => {
    vi.mocked(wishlistApi.list)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ticker: 'NVDA', target_price: null }])
    vi.mocked(wishlistApi.add).mockResolvedValue({ ticker: 'NVDA', target_price: null })

    render(<WishlistWorkspace />)

    fireEvent.change(screen.getByLabelText('Buscar activo'), { target: { value: 'NVDA' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar activo' }))

    await waitFor(() => expect(wishlistApi.add).toHaveBeenCalledWith('NVDA'))
    expect(await screen.findByText('NVDA')).toBeInTheDocument()
    expect(wishlistApi.list).toHaveBeenCalledTimes(2)
  })

  it('sets a target price as a canonical string and refreshes the list', async () => {
    vi.mocked(wishlistApi.list)
      .mockResolvedValueOnce([{ ticker: 'AAPL', target_price: null }])
      .mockResolvedValueOnce([{ ticker: 'AAPL', target_price: '150.00' }])
    vi.mocked(wishlistApi.setTarget).mockResolvedValue({ updated: true })

    render(<WishlistWorkspace />)

    await screen.findByText('AAPL')
    fireEvent.change(screen.getByLabelText('Objetivo para AAPL'), {
      target: { value: '150.00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save target for aapl/i }))

    await waitFor(() => expect(wishlistApi.setTarget).toHaveBeenCalledWith('AAPL', '150.00'))
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Objetivo para AAPL' })).toHaveValue('150.00'),
    )
  })

  it('clears a target price by sending null', async () => {
    vi.mocked(wishlistApi.list)
      .mockResolvedValueOnce([{ ticker: 'AAPL', target_price: '140.00' }])
      .mockResolvedValueOnce([{ ticker: 'AAPL', target_price: null }])
    vi.mocked(wishlistApi.setTarget).mockResolvedValue({ updated: true })

    render(<WishlistWorkspace />)

    await screen.findByRole('textbox', { name: 'Objetivo para AAPL' })
    fireEvent.click(screen.getByRole('button', { name: /clear target for aapl/i }))

    await waitFor(() => expect(wishlistApi.setTarget).toHaveBeenCalledWith('AAPL', null))
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Objetivo para AAPL' })).toHaveValue(''),
    )
  })

  it('removes an entry and refreshes the list', async () => {
    vi.mocked(wishlistApi.list)
      .mockResolvedValueOnce([{ ticker: 'AAPL', target_price: null }])
      .mockResolvedValueOnce([])
    vi.mocked(wishlistApi.remove).mockResolvedValue({ deleted: true })

    render(<WishlistWorkspace />)

    await screen.findByText('AAPL')
    fireEvent.click(screen.getByRole('button', { name: /remove aapl/i }))

    await waitFor(() => expect(wishlistApi.remove).toHaveBeenCalledWith('AAPL'))
    await waitFor(() => expect(screen.queryByText('AAPL')).not.toBeInTheDocument())
  })

  it('surfaces a duplicate ticker (409) as an error, never as success', async () => {
    vi.mocked(wishlistApi.list).mockResolvedValue([])
    vi.mocked(wishlistApi.add).mockRejectedValue(new ApiError(409, 'duplicate ticker'))

    render(<WishlistWorkspace />)

    fireEvent.change(screen.getByLabelText('Buscar activo'), { target: { value: 'AAPL' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar activo' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/409/)
    expect(screen.queryByText(/added/i)).not.toBeInTheDocument()
  })

  it('surfaces a missing item (404) when a target cannot be updated', async () => {
    vi.mocked(wishlistApi.list).mockResolvedValue([{ ticker: 'AAPL', target_price: null }])
    vi.mocked(wishlistApi.setTarget).mockRejectedValue(new ApiError(404, 'not found'))

    render(<WishlistWorkspace />)

    await screen.findByText('AAPL')
    fireEvent.change(screen.getByLabelText('Objetivo para AAPL'), {
      target: { value: '10.00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save target for aapl/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/404/)
  })

  it('surfaces a missing item (404) when a removal cannot be completed', async () => {
    vi.mocked(wishlistApi.list).mockResolvedValue([{ ticker: 'AAPL', target_price: null }])
    vi.mocked(wishlistApi.remove).mockRejectedValue(new ApiError(404, 'not found'))

    render(<WishlistWorkspace />)

    await screen.findByText('AAPL')
    fireEvent.click(screen.getByRole('button', { name: /remove aapl/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/404/)
  })
})
