"""Tests for derived tickers: conversion, persistence use cases and validation."""

from datetime import date
from decimal import Decimal

import pytest

from backend.app.adapters.derived_market_data import DerivedMarketDataProvider
from backend.app.application.derived_tickers import (
    DerivedTicker,
    DerivedTickerUseCases,
    parse_derived_tickers,
)
from backend.app.domain.analysis import PricePoint, QuoteSnapshot


class FakeInnerProvider:
    """Serve fixed quotes and series without any network access."""

    def __init__(self, quotes=None, series=None):
        """Store the fixed responses keyed by ticker."""
        self._quotes = quotes or {}
        self._series = series or {}

    def get_quote(self, ticker):
        """Return the configured quote for ``ticker``, if any."""
        return self._quotes.get(ticker)

    def get_historical_series(self, ticker, period):
        """Return the configured series for ``ticker``, if any."""
        return tuple(self._series.get(ticker, ()))

    def search_symbols(self, query, limit=8):
        """Never match anything."""
        return ()


def btc_provider(fx_rates):
    """Build a derived provider quoting BTC-ARS from a fixed BTC-USD snapshot."""
    inner = FakeInnerProvider(
        quotes={"BTC-USD": QuoteSnapshot(price=Decimal("60000"), currency="USD")},
        series={
            "BTC-USD": (
                PricePoint(
                    date=date(2026, 12, 1),
                    close=Decimal("58000"),
                    high=Decimal("59000"),
                    low=Decimal("57000"),
                    open=Decimal("57500"),
                    volume=Decimal("12.5"),
                ),
            )
        },
    )
    derived = [
        DerivedTicker(
            ticker="BTC-ARS",
            source_ticker="BTC-USD",
            currency="ARS",
            fx_source="ccl",
            factor=Decimal("1"),
        )
    ]
    return DerivedMarketDataProvider(
        inner, loader=lambda: derived, fx_rate=lambda source: fx_rates.get(source)
    )


def test_derived_quote_multiplies_source_price_by_factor_and_fx():
    """BTC-ARS is BTC-USD times the CCL rate, reported in ARS."""
    provider = btc_provider({"ccl": Decimal("1365")})

    quote = provider.get_quote("BTC-ARS")

    assert quote == QuoteSnapshot(price=Decimal("81900000"), currency="ARS")
    # The user's holding: 0.000197 BTC valued in ARS.
    assert quote.price * Decimal("0.000197") == Decimal("16134.3")


def test_derived_series_multiplies_prices_but_not_volume():
    """Historical bars are converted with the same multiplier; volume is untouched."""
    provider = btc_provider({"ccl": Decimal("1365")})

    (point,) = provider.get_historical_series("BTC-ARS", "1mo")

    assert point.close == Decimal("58000") * Decimal("1365")
    assert point.high == Decimal("59000") * Decimal("1365")
    assert point.low == Decimal("57000") * Decimal("1365")
    assert point.open == Decimal("57500") * Decimal("1365")
    assert point.volume == Decimal("12.5")
    assert point.date == date(2026, 12, 1)


def test_derived_quote_is_none_when_fx_rate_is_missing():
    """Without an FX rate there is no converted price, never a guessed one."""
    provider = btc_provider({})

    assert provider.get_quote("BTC-ARS") is None


def test_derived_quote_is_none_when_source_does_not_quote():
    """A reference ticker with no quote yields no derived quote."""
    derived = [
        DerivedTicker(
            ticker="FOO-ARS",
            source_ticker="FOO-USD",
            currency="ARS",
            fx_source="none",
            factor=Decimal("2"),
        )
    ]
    provider = DerivedMarketDataProvider(
        FakeInnerProvider(), loader=lambda: derived, fx_rate=lambda source: Decimal("1")
    )

    assert provider.get_quote("FOO-ARS") is None


def test_derived_with_factor_only_uses_no_fx():
    """The ``none`` FX source applies only the configured factor."""
    derived = [
        DerivedTicker(
            ticker="X-ARS",
            source_ticker="X-USD",
            currency="ARS",
            fx_source="none",
            factor=Decimal("20"),
        )
    ]
    inner = FakeInnerProvider(
        quotes={"X-USD": QuoteSnapshot(price=Decimal("100"), currency="USD")}
    )

    def fail_fx(source):
        """Fail the test if an FX rate is requested for a factor-only derived ticker."""
        raise AssertionError("fx_rate must not be consulted")

    provider = DerivedMarketDataProvider(inner, loader=lambda: derived, fx_rate=fail_fx)

    assert provider.get_quote("X-ARS") == QuoteSnapshot(
        price=Decimal("2000"), currency="ARS"
    )


def test_non_derived_ticker_passes_through_unchanged():
    """Tickers without a derived definition delegate to the inner provider."""
    provider = btc_provider({"ccl": Decimal("1365")})

    assert provider.get_quote("BTC-USD") == QuoteSnapshot(
        price=Decimal("60000"), currency="USD"
    )
    assert provider.get_quote("UNKNOWN") is None


class FakeSettingsRepository:
    """In-memory key/value settings repository."""

    def __init__(self):
        """Start with an empty store."""
        self._settings: dict[str, str] = {}

    def get_setting(self, key):
        """Return the stored value for key, if any."""
        return self._settings.get(key)

    def set_setting(self, *, key, value):
        """Store the value for key."""
        self._settings[key] = value


class FakeUnitOfWork:
    """Minimal unit of work exposing only settings and a no-op commit."""

    def __init__(self, settings):
        """Bind the shared fake settings repository."""
        self.settings = settings

    def __enter__(self):
        """Enter the context."""
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        """Exit the context without suppressing errors."""
        return False

    def commit(self):
        """No-op commit."""
        return None


class FakeUnitOfWorkFactory:
    """Build fake unit of work instances around one settings repository."""

    def __init__(self):
        """Create the shared fake settings repository."""
        self.settings = FakeSettingsRepository()

    def __call__(self):
        """Return a new unit of work over the shared repository."""
        return FakeUnitOfWork(self.settings)


def test_use_cases_round_trip_and_normalize():
    """Definitions are normalized, persisted and re-read verbatim."""
    use_cases = DerivedTickerUseCases(FakeUnitOfWorkFactory())

    result = use_cases.add_ticker(
        ticker=" btc-ars ",
        source_ticker="btc-usd",
        currency="ars",
        fx_source="CCL",
        factor=Decimal("1"),
    )

    assert result == [
        DerivedTicker(
            ticker="BTC-ARS",
            source_ticker="BTC-USD",
            currency="ARS",
            fx_source="ccl",
            factor=Decimal("1"),
        )
    ]
    assert use_cases.list_tickers() == result


def test_use_cases_replace_same_ticker_and_remove():
    """Re-adding a ticker replaces it; removal deletes it exactly once."""
    use_cases = DerivedTickerUseCases(FakeUnitOfWorkFactory())
    use_cases.add_ticker(
        ticker="BTC-ARS", source_ticker="BTC-USD", currency="ARS",
        fx_source="ccl", factor=Decimal("1"),
    )
    use_cases.add_ticker(
        ticker="BTC-ARS", source_ticker="BTC-USD", currency="ARS",
        fx_source="mep", factor=Decimal("2"),
    )

    replaced = use_cases.list_tickers()
    assert len(replaced) == 1
    assert replaced[0].fx_source == "mep"
    assert replaced[0].factor == Decimal("2")

    assert use_cases.remove_ticker("btc-ars") is True
    assert use_cases.list_tickers() == []
    assert use_cases.remove_ticker("BTC-ARS") is False


def test_use_cases_reject_invalid_definitions():
    """Bad currency, FX source, factor or self-reference store nothing."""
    use_cases = DerivedTickerUseCases(FakeUnitOfWorkFactory())
    valid = dict(
        ticker="BTC-ARS", source_ticker="BTC-USD", currency="ARS",
        fx_source="ccl", factor=Decimal("1"),
    )
    for overrides in (
        {"currency": "AR"},
        {"currency": "A1S"},
        {"fx_source": "blue"},
        {"factor": Decimal("0")},
        {"factor": Decimal("-2")},
        {"ticker": "BTC-USD"},
        {"ticker": "bad ticker"},
        {"source_ticker": ""},
    ):
        with pytest.raises(ValueError):
            use_cases.add_ticker(**{**valid, **overrides})

    assert use_cases.list_tickers() == []


def test_parse_derived_tickers_tolerates_corrupt_storage():
    """A corrupt stored value reads as no definitions instead of crashing quotes."""
    assert parse_derived_tickers(None) == []
    assert parse_derived_tickers("not json") == []
    assert parse_derived_tickers('[{"ticker": 3}]') == []
