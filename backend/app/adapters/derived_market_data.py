"""Market-data decorator that prices user-defined derived tickers.

A derived ticker (``BTC-ARS``) does not quote anywhere; this provider prices
it from its configured reference (``BTC-USD``) multiplied by the configured
factor and FX rate. A missing reference quote or a missing FX rate yields no
quote at all, never a guessed number — the same rule the inner providers
apply to unknown currencies. Everything consumers do with quotes (holdings,
asset page, valuations, alerts) therefore works for derived tickers without
knowing they are derived.
"""

from collections.abc import Callable, Iterable
from decimal import Decimal

from backend.app.application.derived_tickers import DerivedTicker
from backend.app.application.ports import MarketDataProviderPort
from backend.app.domain.analysis import PricePoint, QuoteSnapshot
from backend.app.domain.tickers import TickerMatch


class DerivedMarketDataProvider(MarketDataProviderPort):
    """Wrap a market-data provider, converting quotes for derived tickers."""

    def __init__(
        self,
        inner: MarketDataProviderPort,
        loader: Callable[[], Iterable[DerivedTicker]],
        fx_rate: Callable[[str], Decimal | None],
    ) -> None:
        """Initialize with the wrapped provider, definition loader and FX resolver.

        Args:
            inner: Provider that quotes real symbols.
            loader: Returns the current derived definitions; called per lookup
                so Settings edits apply without a restart.
            fx_rate: Resolves ``"ccl"`` or ``"mep"`` to the current ARS per
                USD rate, or ``None`` when the rate is unavailable.
        """
        self._inner = inner
        self._loader = loader
        self._fx_rate = fx_rate

    def _definition_for(self, ticker: str) -> DerivedTicker | None:
        """Return the derived definition for ``ticker``, if one is configured.

        A loader failure (settings store unreachable) must never break real
        quotes, so it reads as "not derived" and delegates to the inner
        provider.
        """
        normalized = ticker.strip().upper()
        try:
            entries = self._loader()
        except Exception:
            return None
        for entry in entries:
            if entry.ticker == normalized:
                return entry
        return None

    def _multiplier(self, entry: DerivedTicker) -> Decimal | None:
        """Return the factor × FX multiplier, or ``None`` when FX is missing."""
        if entry.fx_source == "none":
            return entry.factor
        rate = self._fx_rate(entry.fx_source)
        if rate is None or rate <= 0:
            return None
        return entry.factor * rate

    def get_quote(self, ticker: str) -> QuoteSnapshot | None:
        """Return the converted quote for derived tickers, else delegate."""
        entry = self._definition_for(ticker)
        if entry is None:
            return self._inner.get_quote(ticker)
        source = self._inner.get_quote(entry.source_ticker)
        if source is None:
            return None
        multiplier = self._multiplier(entry)
        if multiplier is None:
            return None
        return QuoteSnapshot(
            price=source.price * multiplier, currency=entry.currency
        )

    def get_historical_series(self, ticker: str, period: str) -> tuple[PricePoint, ...]:
        """Return the reference series converted by the current multiplier.

        Applying today's FX rate to the whole series keeps percentage moves
        exact and historical levels approximate, which the Settings copy and
        the feature log state explicitly. Volume is never scaled.
        """
        entry = self._definition_for(ticker)
        if entry is None:
            return tuple(self._inner.get_historical_series(ticker, period))
        multiplier = self._multiplier(entry)
        if multiplier is None:
            return ()
        return tuple(
            PricePoint(
                date=point.date,
                close=point.close * multiplier,
                high=None if point.high is None else point.high * multiplier,
                low=None if point.low is None else point.low * multiplier,
                open=None if point.open is None else point.open * multiplier,
                volume=point.volume,
            )
            for point in self._inner.get_historical_series(entry.source_ticker, period)
        )

    def search_symbols(
        self, query: str, limit: int = 8
    ) -> tuple[TickerMatch, ...]:
        """Delegate search to the inner provider; derived tickers are not searchable."""
        return tuple(self._inner.search_symbols(query, limit))
