"""Tests for the yfinance market-data adapter without network calls."""

from datetime import date, datetime
from decimal import Decimal

from backend.app.adapters.market_data import YFinanceMarketDataProvider
from backend.app.domain.analysis import PricePoint, QuoteSnapshot


class FakeCloseSeries:
    """Provide a pandas-like indexed close series for adapter tests."""

    def __init__(self, index, values):
        self._index = list(index)
        self._values = list(values)

    def dropna(self):
        """Return dated closes with missing values removed."""
        pairs = [
            (stamp, value)
            for stamp, value in zip(self._index, self._values)
            if value is not None
        ]
        return FakeCloseSeries(
            [stamp for stamp, _ in pairs], [value for _, value in pairs]
        )

    def items(self):
        """Return (timestamp, value) pairs like a pandas Series."""
        return list(zip(self._index, self._values))


class FakeHistory:
    """Provide the OHLC columns expected from a yfinance history frame."""

    def __init__(self, index, closes, highs=None, lows=None, opens=None, volumes=None):
        self._closes = FakeCloseSeries(index, closes)
        self._highs = None if highs is None else FakeCloseSeries(index, highs)
        self._lows = None if lows is None else FakeCloseSeries(index, lows)
        self._opens = None if opens is None else FakeCloseSeries(index, opens)
        self._volumes = None if volumes is None else FakeCloseSeries(index, volumes)

    def __getitem__(self, column):
        """Return the requested price column, or raise like pandas would."""
        columns = {
            "Close": self._closes,
            "High": self._highs,
            "Low": self._lows,
            "Open": self._opens,
            "Volume": self._volumes,
        }
        series = columns.get(column)
        if series is None:
            raise KeyError(column)
        return series


class FakeTicker:
    """Expose controlled price information and dated historical bars."""

    def __init__(self, info, closes, index=None, highs=None, lows=None, opens=None, volumes=None):
        self.info = info
        self._closes = closes
        self._highs = highs
        self._lows = lows
        self._opens = opens
        self._volumes = volumes
        self._index = [] if index is None else index

    def history(self, period):
        """Return dated OHLC history for the requested period."""
        return FakeHistory(
            self._index,
            self._closes,
            self._highs,
            self._lows,
            self._opens,
            self._volumes,
        )


def test_quote_carries_the_provider_currency():
    """The adapter reports the currency the instrument is quoted in."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"currentPrice": 4802.5, "currency": "ARS"}, []
        )
    )

    quote = provider.get_quote("PAMP.BA")

    assert quote == QuoteSnapshot(price=Decimal("4802.5"), currency="ARS")


def test_quote_without_a_usable_currency_still_reports_the_price():
    """An unrecognizable currency field becomes unknown instead of a guess."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"currentPrice": 12.34, "currency": "dólares"}, []
        )
    )

    quote = provider.get_quote("AAPL")

    assert quote == QuoteSnapshot(price=Decimal("12.34"), currency=None)


def test_quote_divides_user_flagged_percent_of_par_ticker_by_100():
    """A user-flagged ON quoted per 100 nominales is converted even when
    Yahoo reports it as EQUITY."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"regularMarketPrice": 162230.0, "quoteType": "EQUITY", "currency": "ARS"}, []
        ),
        percent_of_par=lambda: {"YFCOO.BA"},
    )

    quote = provider.get_quote("YFCOO.BA")

    assert quote == QuoteSnapshot(price=Decimal("1622.3"), currency="ARS")


def test_quote_keeps_unflagged_equity_raw():
    """A plain equity without fundamental data is not rescaled."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"regularMarketPrice": 162230.0, "quoteType": "EQUITY", "currency": "ARS"}, []
        ),
        percent_of_par=lambda: {"OTHER.BA"},
    )

    quote = provider.get_quote("YFCOO.BA")

    assert quote == QuoteSnapshot(price=Decimal("162230"), currency="ARS")


def test_historical_series_divides_flagged_ticker_closes_by_100():
    """Flagged tickers get the same ÷100 conversion in history."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "EQUITY"}, [161930.0, 162230.0], index
        ),
        percent_of_par=lambda: {"YFCOO.BA"},
    )

    series = provider.get_historical_series("YFCOO.BA", "1mo")

    assert series == (
        PricePoint(date=date(2024, 1, 2), close=Decimal("1619.3")),
        PricePoint(date=date(2024, 1, 3), close=Decimal("1622.3")),
    )


def test_historical_series_carries_high_and_low_from_provider():
    """Daily highs and lows are preserved alongside the canonical close."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "EQUITY"},
            [10.0, 11.0],
            index,
            highs=[10.5, 11.8],
            lows=[9.5, 10.2],
        )
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series == (
        PricePoint(
            date=date(2024, 1, 2),
            close=Decimal("10"),
            high=Decimal("10.5"),
            low=Decimal("9.5"),
        ),
        PricePoint(
            date=date(2024, 1, 3),
            close=Decimal("11"),
            high=Decimal("11.8"),
            low=Decimal("10.2"),
        ),
    )


def test_historical_series_scales_high_and_low_like_close_for_bonds():
    """The per-100 nominal conversion applies to the whole OHLC bar."""
    index = [datetime(2024, 1, 2)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "BOND"}, [100.0], index, highs=[105.0], lows=[98.0]
        )
    )

    series = provider.get_historical_series("YFC00.BA", "1mo")

    assert series == (
        PricePoint(
            date=date(2024, 1, 2),
            close=Decimal("1.0"),
            high=Decimal("1.05"),
            low=Decimal("0.98"),
        ),
    )


def test_historical_series_without_high_low_columns_stays_close_only():
    """A provider without OHLC columns still yields valid close-only points."""
    index = [datetime(2024, 1, 2)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker({"quoteType": "EQUITY"}, [10.0], index)
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series == (
        PricePoint(date=date(2024, 1, 2), close=Decimal("10"), high=None, low=None),
    )


def test_quote_divides_bond_prices_by_100():
    """An Argentine corporate bond is quoted per 100 nominal units."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"currentPrice": 96.38, "quoteType": "BOND", "currency": "USD"}, []
        )
    )

    quote = provider.get_quote("YFC00.BA")

    assert quote == QuoteSnapshot(price=Decimal("0.9638"), currency="USD")


def test_historical_series_divides_bond_closes_by_100():
    """BOND closes need the same per-100 nominal conversion as current quotes."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "BOND"}, [100.0, 105.0], index
        )
    )

    series = provider.get_historical_series("YFC00.BA", "1mo")

    assert series == (
        PricePoint(date=date(2024, 1, 2), close=Decimal("1.0")),
        PricePoint(date=date(2024, 1, 3), close=Decimal("1.05")),
    )


def test_current_price_uses_available_provider_field():
    """The adapter converts a current quote to Decimal without binary floats."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"currentPrice": 12.34, "previousClose": 11.0}, []
        )
    )

    assert provider.get_quote("AAPL") == QuoteSnapshot(Decimal("12.34"), None)


def test_current_price_falls_back_to_previous_close():
    """The adapter uses previous close when live fields are absent."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker({"previousClose": 9.75}, [])
    )

    assert provider.get_quote("AAPL") == QuoteSnapshot(Decimal("9.75"), None)


def test_historical_series_pairs_dates_with_decimal_closes():
    """Dated closes become PricePoints in provider (chronological) order."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3), datetime(2024, 1, 4)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker({}, [10.1, 12.25, 9.5], index)
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series == (
        PricePoint(date=date(2024, 1, 2), close=Decimal("10.1")),
        PricePoint(date=date(2024, 1, 3), close=Decimal("12.25")),
        PricePoint(date=date(2024, 1, 4), close=Decimal("9.5")),
    )


def test_historical_series_skips_missing_closes():
    """Missing provider closes drop out so the series has no invented points."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3), datetime(2024, 1, 4)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker({}, [10.1, None, 12.25], index)
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series == (
        PricePoint(date=date(2024, 1, 2), close=Decimal("10.1")),
        PricePoint(date=date(2024, 1, 4), close=Decimal("12.25")),
    )


def test_historical_series_skips_non_positive_closes():
    """Non-positive closes are not valid market prices and are dropped."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker({}, [11.0, -3.0], index)
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series == (PricePoint(date=date(2024, 1, 2), close=Decimal("11.0")),)


def test_provider_failure_returns_unavailable_data():
    """Provider exceptions produce unknown data instead of invented prices."""

    def failing_ticker_factory(ticker):
        raise RuntimeError("market provider unavailable")

    provider = YFinanceMarketDataProvider(ticker_factory=failing_ticker_factory)

    assert provider.get_quote("AAPL") is None
    assert provider.get_historical_series("AAPL", "1y") == ()


def test_historical_series_skips_entries_with_unparseable_dates():
    """Entries whose index is not a date are dropped; valid ones survive."""
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {},
            [10.0, 11.0, 12.0],
            index=["not-a-date", datetime(2024, 1, 3, 9, 30), None],
        )
    )

    assert provider.get_historical_series("AAPL", "1y") == (
        PricePoint(date=date(2024, 1, 3), close=Decimal("11.0")),
    )


def test_historical_series_carries_open_and_volume_from_provider():
    """Open prices and volumes are preserved alongside close and range."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "EQUITY"},
            [10.0, 11.0],
            index,
            highs=[10.5, 11.8],
            lows=[9.5, 10.2],
            opens=[9.8, 10.4],
            volumes=[1000, 2500],
        )
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series == (
        PricePoint(
            date=date(2024, 1, 2),
            close=Decimal("10"),
            high=Decimal("10.5"),
            low=Decimal("9.5"),
            open=Decimal("9.8"),
            volume=Decimal("1000"),
        ),
        PricePoint(
            date=date(2024, 1, 3),
            close=Decimal("11"),
            high=Decimal("11.8"),
            low=Decimal("10.2"),
            open=Decimal("10.4"),
            volume=Decimal("2500"),
        ),
    )


def test_open_scales_per_hundred_for_bonds_but_volume_does_not():
    """A per-100-nominal bond scales open like close; volume is never scaled."""
    index = [datetime(2024, 1, 2)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "BOND"},
            [9638.0],
            index,
            opens=[9700.0],
            volumes=[500],
        )
    )

    series = provider.get_historical_series("AL30.BA", "1mo")

    assert series[0].close == Decimal("96.38")
    assert series[0].open == Decimal("97.00")
    assert series[0].volume == Decimal("500")


def test_open_and_volume_are_none_when_provider_omits_them():
    """Close-only providers keep working; missing open/volume become null."""
    index = [datetime(2024, 1, 2)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker({"quoteType": "EQUITY"}, [10.0], index)
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series[0].open is None
    assert series[0].volume is None


def test_invalid_open_and_volume_are_dropped_not_invented():
    """NaN/non-finite/unparseable open or volume map to null; volume 0 is kept."""
    index = [datetime(2024, 1, 2), datetime(2024, 1, 3)]
    provider = YFinanceMarketDataProvider(
        ticker_factory=lambda ticker: FakeTicker(
            {"quoteType": "EQUITY"},
            [10.0, 11.0],
            index,
            opens=[float("nan"), 9.9],
            volumes=[0, "not-a-number"],
        )
    )

    series = provider.get_historical_series("AAPL", "1mo")

    assert series[0].open is None
    assert series[0].volume == Decimal("0")  # no trading that day is real data
    assert series[1].open == Decimal("9.9")
    assert series[1].volume is None
