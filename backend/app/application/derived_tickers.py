"""Application use cases for user-defined derived tickers.

A derived ticker is a synthetic symbol that does not quote anywhere, priced
from a reference ticker that does: ``BTC-ARS`` from ``BTC-USD`` times an FX
rate (CCL or MEP) and an optional factor. Definitions live in the existing
``app_settings`` key/value store as JSON, exactly like the percent-of-par
ticker list, so they need no schema migration. The market-data layer reads
them through a loader callable and converts quotes and series before any
consumer (holdings, asset page, valuations, alerts) sees them.
"""

import json
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

from backend.app.application.ports import PortfolioUnitOfWorkFactory

SETTING_KEY = "derived_tickers"
MAX_DERIVED_TICKERS = 40
MAX_TICKER_LENGTH = 32
FX_SOURCES = ("ccl", "mep", "none")


@dataclass(frozen=True)
class DerivedTicker:
    """One user-defined derived ticker.

    Attributes:
        ticker: The synthetic symbol the user holds (for example ``BTC-ARS``).
        source_ticker: The quoting reference symbol (for example ``BTC-USD``).
        currency: ISO currency the derived price is expressed in.
        fx_source: ``ccl``, ``mep`` or ``none`` (factor only).
        factor: Extra multiplier applied on top of the FX rate.
    """

    ticker: str
    source_ticker: str
    currency: str
    fx_source: str = "ccl"
    factor: Decimal = Decimal("1")


def _validate_ticker(raw: object, field: str) -> str:
    """Return the normalized ticker or raise for an invalid value.

    Args:
        raw: One user-supplied ticker.
        field: Name used in error messages.

    Returns:
        The trimmed, upper-cased ticker.

    Raises:
        ValueError: When the ticker is empty, too long, or has invalid characters.
    """
    if not isinstance(raw, str):
        raise ValueError(f"{field} must be a string")
    candidate = raw.strip().upper()
    if not candidate:
        raise ValueError(f"{field} must not be empty")
    if len(candidate) > MAX_TICKER_LENGTH:
        raise ValueError(f"{field} is too long")
    if not all(char.isalnum() or char in ".-^" for char in candidate):
        raise ValueError(f"invalid {field}: {raw!r}")
    return candidate


def _validate_definition(
    *,
    ticker: object,
    source_ticker: object,
    currency: object,
    fx_source: object,
    factor: object,
) -> DerivedTicker:
    """Validate one derived definition and return it normalized.

    Raises:
        ValueError: When any field is invalid, the factor is not a positive
            finite number, or the ticker derives from itself.
    """
    custom = _validate_ticker(ticker, "ticker")
    source = _validate_ticker(source_ticker, "source ticker")
    if custom == source:
        raise ValueError("ticker must differ from its source ticker")
    if not isinstance(currency, str):
        raise ValueError("currency must be a string")
    currency_code = currency.strip().upper()
    if len(currency_code) != 3 or not currency_code.isalpha() or not currency_code.isascii():
        raise ValueError(f"invalid currency: {currency!r}")
    if not isinstance(fx_source, str) or fx_source.strip().lower() not in FX_SOURCES:
        raise ValueError(f"invalid fx source: {fx_source!r}")
    try:
        factor_value = factor if isinstance(factor, Decimal) else Decimal(str(factor))
    except (InvalidOperation, ValueError) as error:
        raise ValueError(f"invalid factor: {factor!r}") from error
    if not factor_value.is_finite() or factor_value <= 0:
        raise ValueError("factor must be a positive number")
    return DerivedTicker(
        ticker=custom,
        source_ticker=source,
        currency=currency_code,
        fx_source=fx_source.strip().lower(),
        factor=factor_value,
    )


def serialize_derived_tickers(entries: list[DerivedTicker]) -> str:
    """Serialize derived definitions into the stored JSON value.

    Args:
        entries: The definitions to persist, in display order.

    Returns:
        The JSON string stored under ``SETTING_KEY``.
    """
    return json.dumps(
        [
            {
                "ticker": entry.ticker,
                "source_ticker": entry.source_ticker,
                "currency": entry.currency,
                "fx_source": entry.fx_source,
                "factor": str(entry.factor),
            }
            for entry in entries
        ]
    )


def parse_derived_tickers(raw: str | None) -> list[DerivedTicker]:
    """Parse the stored JSON value into derived definitions.

    Corrupt or partially invalid storage reads as the valid subset instead of
    crashing every quote lookup: a broken setting must never take the market
    data layer down.

    Args:
        raw: The persisted setting value, or ``None`` when unset.

    Returns:
        The valid definitions in stored order; an empty list when unset,
        corrupt, or holding only invalid entries.
    """
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return []
    if not isinstance(data, list):
        return []
    parsed: list[DerivedTicker] = []
    for record in data:
        if not isinstance(record, dict):
            continue
        try:
            entry = _validate_definition(
                ticker=record.get("ticker"),
                source_ticker=record.get("source_ticker"),
                currency=record.get("currency"),
                fx_source=record.get("fx_source", "ccl"),
                factor=record.get("factor", "1"),
            )
        except ValueError:
            continue
        if entry.ticker not in {known.ticker for known in parsed}:
            parsed.append(entry)
    return parsed


class DerivedTickerUseCases:
    """Read, add and remove user-defined derived tickers."""

    def __init__(self, unit_of_work_factory: PortfolioUnitOfWorkFactory) -> None:
        """Initialize with a caller-supplied unit of work factory."""
        self._unit_of_work_factory = unit_of_work_factory

    def list_tickers(self) -> list[DerivedTicker]:
        """Return the configured derived tickers in stored order."""
        with self._unit_of_work_factory() as unit_of_work:
            return parse_derived_tickers(unit_of_work.settings.get_setting(SETTING_KEY))

    def add_ticker(
        self,
        *,
        ticker: str,
        source_ticker: str,
        currency: str,
        fx_source: str = "ccl",
        factor: Decimal = Decimal("1"),
    ) -> list[DerivedTicker]:
        """Add a derived ticker, replacing any definition with the same ticker.

        Args:
            ticker: Synthetic symbol, for example ``BTC-ARS``.
            source_ticker: Quoting reference symbol, for example ``BTC-USD``.
            currency: ISO currency of the derived price.
            fx_source: ``ccl``, ``mep`` or ``none``.
            factor: Positive multiplier applied on top of the FX rate.

        Returns:
            The full persisted list after the change.

        Raises:
            ValueError: When the definition is invalid or the list is full.
        """
        entry = _validate_definition(
            ticker=ticker,
            source_ticker=source_ticker,
            currency=currency,
            fx_source=fx_source,
            factor=factor,
        )
        entries = [known for known in self.list_tickers() if known.ticker != entry.ticker]
        if len(entries) >= MAX_DERIVED_TICKERS:
            raise ValueError("too many derived tickers")
        entries.append(entry)
        self._save(entries)
        return entries

    def remove_ticker(self, ticker: str) -> bool:
        """Remove the derived definition for ``ticker`` when it exists.

        Args:
            ticker: Synthetic symbol to remove, any casing.

        Returns:
            ``True`` when a definition was removed, ``False`` otherwise.
        """
        if not isinstance(ticker, str):
            return False
        candidate = ticker.strip().upper()
        entries = self.list_tickers()
        remaining = [entry for entry in entries if entry.ticker != candidate]
        if len(remaining) == len(entries):
            return False
        self._save(remaining)
        return True

    def _save(self, entries: list[DerivedTicker]) -> None:
        """Persist the complete derived list in one transaction."""
        with self._unit_of_work_factory() as unit_of_work:
            unit_of_work.settings.set_setting(
                key=SETTING_KEY, value=serialize_derived_tickers(entries)
            )
            unit_of_work.commit()
