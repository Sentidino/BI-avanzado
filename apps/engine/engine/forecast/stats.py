"""Previsión de una serie mensual comparando varios modelos.

Se prueban siempre una referencia ingenua, un suavizado exponencial y un ARIMA. Cada uno se
ajusta sin los últimos meses, se mide su error sobre ellos (validación retrospectiva) y gana el
de menor error. Si ninguno mejora a la referencia, se usa la referencia y se dice.

Reglas de honestidad:
  - con menos de 12 meses de historia no hay previsión;
  - con menos de 24 no se modela la estacionalidad y se avisa.

Una previsión es una estimación, no un importe contable: los modelos trabajan con números en
coma flotante y el resultado se devuelve como `Decimal` redondeado al céntimo. La historia de
la que parten sí sale de la contabilidad en `Decimal`.
"""

import warnings
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

import numpy as np
import pandas as pd
from statsmodels.tsa.exponential_smoothing.ets import ETSModel
from statsmodels.tsa.statespace.sarimax import SARIMAX

from engine.metrics.periods import add_months

MIN_HISTORY = 12  # meses: por debajo no se muestra previsión
MIN_SEASONAL_HISTORY = 24  # meses: por debajo no se modela la estacionalidad
SEASON = 12
HOLDOUT = 12  # meses de validación retrospectiva
MIN_HOLDOUT = 6
HORIZON = 12
CENT = Decimal("0.01")
# Cuantiles de la normal para los intervalos de la referencia ingenua.
Z80 = 1.2815515655446004
Z95 = 1.959963984540054

MODEL_NAMES = {
    "ingenuo": "Último valor (referencia)",
    "ingenuo_estacional": "Mismo mes del año anterior (referencia)",
    "suavizado": "Suavizado exponencial",
    "suavizado_estacional": "Suavizado exponencial con estacionalidad",
    "arima": "ARIMA",
    "sarima": "SARIMA",
}


@dataclass(frozen=True)
class Band:
    """Valor central e intervalos de cada mes previsto."""

    mean: np.ndarray
    low80: np.ndarray
    high80: np.ndarray
    low95: np.ndarray
    high95: np.ndarray


@dataclass(frozen=True)
class Point:
    month: date
    value: Decimal
    low80: Decimal
    high80: Decimal
    low95: Decimal
    high95: Decimal

    def to_dict(self) -> dict[str, str]:
        return {
            "mes": self.month.isoformat(),
            "valor": str(self.value),
            "inf80": str(self.low80),
            "sup80": str(self.high80),
            "inf95": str(self.low95),
            "sup95": str(self.high95),
        }


@dataclass(frozen=True)
class Candidate:
    model: str
    wape: Decimal | None  # None si no se pudo ajustar o no hay con qué comparar

    def to_dict(self) -> dict[str, Any]:
        return {
            "modelo": self.model,
            "nombre": MODEL_NAMES[self.model],
            "wape": None if self.wape is None else str(self.wape),
        }


@dataclass(frozen=True)
class Forecast:
    available: bool
    history_months: int
    reason: str | None = None
    model: str | None = None
    wape: Decimal | None = None
    reference_wape: Decimal | None = None
    validation_months: int = 0
    seasonal: bool = False
    beats_reference: bool = False
    warnings: list[str] = field(default_factory=list)
    candidates: list[Candidate] = field(default_factory=list)
    points: list[Point] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "disponible": self.available,
            "motivo": self.reason,
            "meses_historia": self.history_months,
            "modelo": self.model,
            "modelo_nombre": MODEL_NAMES[self.model] if self.model else None,
            "wape": None if self.wape is None else str(self.wape),
            "wape_referencia": None if self.reference_wape is None else str(self.reference_wape),
            "meses_validacion": self.validation_months,
            "estacional": self.seasonal,
            "mejora_referencia": self.beats_reference,
            "avisos": self.warnings,
            "modelos": [c.to_dict() for c in self.candidates],
            "puntos": [p.to_dict() for p in self.points],
        }


Fitter = Callable[[pd.Series, int], Band]


def _naive(series: pd.Series, horizon: int) -> Band:
    values = series.to_numpy(dtype=float)
    mean = np.full(horizon, values[-1])
    sigma = float(np.std(np.diff(values), ddof=1)) if len(values) > 2 else 0.0
    spread = sigma * np.sqrt(np.arange(1, horizon + 1))
    return Band(mean, mean - Z80 * spread, mean + Z80 * spread, mean - Z95 * spread,
                mean + Z95 * spread)  # fmt: skip


def _seasonal_naive(series: pd.Series, horizon: int) -> Band:
    values = series.to_numpy(dtype=float)
    mean = np.array([values[len(values) - SEASON + (step % SEASON)] for step in range(horizon)])
    errors = values[SEASON:] - values[:-SEASON]
    sigma = float(np.std(errors, ddof=1)) if len(errors) > 1 else float(np.abs(errors).mean())
    spread = sigma * np.sqrt(np.arange(horizon) // SEASON + 1)
    return Band(mean, mean - Z80 * spread, mean + Z80 * spread, mean - Z95 * spread,
                mean + Z95 * spread)  # fmt: skip


def _ets(seasonal: bool) -> Fitter:
    def fit(series: pd.Series, horizon: int) -> Band:
        model = ETSModel(
            series,
            error="add",
            trend="add",
            damped_trend=True,
            seasonal="add" if seasonal else None,
            seasonal_periods=SEASON if seasonal else None,
        )
        result = model.fit(disp=False)
        start = len(series)
        prediction = result.get_prediction(start=start, end=start + horizon - 1)
        mean = prediction.predicted_mean.to_numpy(dtype=float)
        pi80 = prediction.pred_int(alpha=0.2).to_numpy(dtype=float)
        pi95 = prediction.pred_int(alpha=0.05).to_numpy(dtype=float)
        return Band(mean, pi80[:, 0], pi80[:, 1], pi95[:, 0], pi95[:, 1])

    return fit


def _arima(seasonal: bool) -> Fitter:
    def fit(series: pd.Series, horizon: int) -> Band:
        model = SARIMAX(
            series,
            order=(0, 1, 1),
            seasonal_order=(0, 1, 1, SEASON) if seasonal else (0, 0, 0, 0),
            trend=None if seasonal else "c",
        )
        result = model.fit(disp=False)
        forecast = result.get_forecast(horizon)
        mean = np.asarray(forecast.predicted_mean, dtype=float)
        ci80 = np.asarray(forecast.conf_int(alpha=0.2), dtype=float)
        ci95 = np.asarray(forecast.conf_int(alpha=0.05), dtype=float)
        return Band(mean, ci80[:, 0], ci80[:, 1], ci95[:, 0], ci95[:, 1])

    return fit


def _safe(fitter: Fitter, series: pd.Series, horizon: int) -> Band | None:
    """Un modelo que no converge o devuelve valores no finitos queda fuera, sin romper."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            band = fitter(series, horizon)
    except Exception:  # noqa: BLE001 - statsmodels lanza tipos muy variados al no converger
        return None
    arrays = (band.mean, band.low80, band.high80, band.low95, band.high95)
    return band if all(np.all(np.isfinite(a)) for a in arrays) else None


def wape(actual: np.ndarray, predicted: np.ndarray) -> Decimal | None:
    """Error absoluto ponderado: suma de errores entre suma de valores reales, en tanto por uno."""
    total = float(np.abs(actual).sum())
    if total == 0:
        return None
    return Decimal(str(float(np.abs(actual - predicted).sum()) / total)).quantize(
        Decimal("0.0001")
    )


def _money(value: float) -> Decimal:
    return Decimal(str(value)).quantize(CENT)


def _holdout(months: int) -> int:
    """Meses que se reservan para validar: 12 cuando la historia lo permite."""
    if months >= MIN_SEASONAL_HISTORY + HOLDOUT:
        return HOLDOUT
    if months >= MIN_SEASONAL_HISTORY:
        # Se prefiere dejar 24 meses de ajuste a los modelos estacionales.
        return max(months - MIN_SEASONAL_HISTORY, MIN_HOLDOUT)
    return max(months // 3, 4)


def forecast_series(history: list[tuple[date, Decimal]], horizon: int = HORIZON) -> Forecast:
    """Previsión de los `horizon` meses siguientes a una historia de meses completos y seguidos."""
    months = len(history)
    if months < MIN_HISTORY:
        return Forecast(
            available=False,
            history_months=months,
            reason=(
                f"Hay {months} meses de historia y hacen falta al menos {MIN_HISTORY} "
                "para prever con un mínimo de fiabilidad."
            ),
        )
    index = pd.date_range(history[0][0].replace(day=1), periods=months, freq="MS")
    series = pd.Series([float(value) for _month, value in history], index=index)
    if float(series.abs().sum()) == 0:
        return Forecast(
            available=False, history_months=months, reason="La serie no tiene movimiento."
        )

    seasonal = months >= MIN_SEASONAL_HISTORY
    notes: list[str] = []
    if not seasonal:
        notes.append(
            f"Con {months} meses de historia no se modela la estacionalidad "
            f"(hacen falta {MIN_SEASONAL_HISTORY})."
        )

    reference = "ingenuo_estacional" if seasonal else "ingenuo"
    fitters: dict[str, Fitter] = {
        reference: _seasonal_naive if seasonal else _naive,
        "suavizado": _ets(False),
        "arima": _arima(False),
    }
    if seasonal:
        fitters["suavizado_estacional"] = _ets(True)
        fitters["sarima"] = _arima(True)

    holdout = _holdout(months)
    train, test = series.iloc[:-holdout], series.iloc[-holdout:].to_numpy(dtype=float)
    scores: dict[str, Decimal | None] = {}
    for name, fitter in fitters.items():
        needs = MIN_SEASONAL_HISTORY if name in ("suavizado_estacional", "sarima") else SEASON
        if name == "ingenuo":
            needs = 2
        band = _safe(fitter, train, holdout) if len(train) >= needs else None
        scores[name] = None if band is None else wape(test, band.mean)
    if holdout < HOLDOUT:
        notes.append(
            f"El error se ha medido sobre los últimos {holdout} meses, no sobre 12, "
            "porque la historia es corta."
        )

    reference_score = scores[reference]
    ranked = sorted(
        ((score, name) for name, score in scores.items() if score is not None),
        key=lambda item: item[0],
    )
    chosen = reference
    if ranked and reference_score is not None and ranked[0][0] < reference_score:
        chosen = ranked[0][1]
    band = _safe(fitters[chosen], series, horizon)
    if band is None and chosen != reference:
        chosen = reference
        band = _safe(fitters[reference], series, horizon)
    if band is None:
        return Forecast(
            available=False,
            history_months=months,
            reason="Ningún modelo ha podido ajustarse a esta serie.",
        )
    beats = chosen != reference
    if not beats:
        notes.append(
            "Ningún modelo mejora a la referencia: se muestra la referencia "
            f"({MODEL_NAMES[reference].lower()})."
        )

    first = add_months(history[-1][0].replace(day=1), 1)
    points = [
        Point(
            add_months(first, step),
            _money(band.mean[step]),
            _money(band.low80[step]),
            _money(band.high80[step]),
            _money(band.low95[step]),
            _money(band.high95[step]),
        )
        for step in range(horizon)
    ]
    return Forecast(
        available=True,
        history_months=months,
        model=chosen,
        wape=scores[chosen],
        reference_wape=reference_score,
        validation_months=holdout,
        seasonal=seasonal,
        beats_reference=beats,
        warnings=notes,
        candidates=[Candidate(name, score) for name, score in scores.items()],
        points=points,
    )
