"""Previsión de series: series sintéticas con tendencia y estacionalidad conocidas."""

import math
from datetime import date
from decimal import Decimal

import numpy as np

from engine.forecast.stats import forecast_series, wape
from engine.metrics.periods import add_months

START = date(2022, 1, 1)


def _series(months: int, level: float, slope: float, amplitude: float, noise: float, seed: int = 3):
    rng = np.random.default_rng(seed)
    return [
        (
            add_months(START, t),
            Decimal(
                str(
                    round(
                        level
                        + slope * t
                        + amplitude * math.sin(2 * math.pi * t / 12)
                        + float(rng.normal(0, noise)),
                        2,
                    )
                )
            ),
        )
        for t in range(months)
    ]


def _truth(t: int, level: float, slope: float, amplitude: float) -> float:
    return level + slope * t + amplitude * math.sin(2 * math.pi * t / 12)


def test_wape_es_error_absoluto_entre_total_real():
    assert wape(np.array([100.0, 200.0]), np.array([110.0, 170.0])) == Decimal("0.1333")
    assert wape(np.array([0.0, 0.0]), np.array([1.0, 2.0])) is None


def test_con_menos_de_12_meses_no_hay_prevision():
    result = forecast_series(_series(11, 1000, 10, 0, 5))
    assert not result.available
    assert result.history_months == 11
    assert "12" in (result.reason or "")
    assert result.points == []


def test_con_menos_de_24_meses_no_se_modela_estacionalidad_y_se_avisa():
    result = forecast_series(_series(18, 1000, 20, 200, 5))
    assert result.available
    assert not result.seasonal
    assert result.model in ("ingenuo", "suavizado", "arima")
    assert any("estacionalidad" in note for note in result.warnings)
    assert {c.model for c in result.candidates} == {"ingenuo", "suavizado", "arima"}


def test_tendencia_y_estacionalidad_conocidas_se_recuperan():
    level, slope, amplitude = 10_000.0, 150.0, 2_000.0
    result = forecast_series(_series(48, level, slope, amplitude, 100))
    assert result.available and result.seasonal
    assert result.validation_months == 12
    assert result.model in ("suavizado_estacional", "sarima")
    assert result.beats_reference
    assert result.wape is not None and result.reference_wape is not None
    assert result.wape < result.reference_wape
    assert result.wape < Decimal("0.05")
    assert len(result.points) == 12
    assert result.points[0].month == date(2026, 1, 1)
    for step, point in enumerate(result.points):
        truth = _truth(48 + step, level, slope, amplitude)
        assert abs(float(point.value) - truth) / truth < 0.06
        assert point.low95 <= point.low80 <= point.value <= point.high80 <= point.high95


def test_tendencia_sin_estacionalidad():
    result = forecast_series(_series(40, 5_000, 100, 0, 40))
    assert result.available
    # A 12 meses vista, la tendencia conocida deja la serie en torno a 5.000 + 100 * 51.
    last = float(result.points[-1].value)
    assert abs(last - (5_000 + 100 * 51)) / (5_000 + 100 * 51) < 0.08
    assert result.beats_reference


def test_si_nada_mejora_a_la_referencia_se_muestra_la_referencia_y_se_dice():
    # Estacionalidad exacta, sin tendencia ni ruido: repetir el año anterior no tiene error.
    history = [
        (add_months(START, t), Decimal(1000 + 300 * (t % 12))) for t in range(48)
    ]
    result = forecast_series(history)
    assert result.model == "ingenuo_estacional"
    assert not result.beats_reference
    assert result.wape == Decimal("0.0000")
    assert any("referencia" in note for note in result.warnings)
    assert [p.value for p in result.points] == [Decimal(1000 + 300 * m) for m in range(12)]


def test_historia_entre_24_y_36_meses_valida_con_menos_meses_y_lo_dice():
    result = forecast_series(_series(30, 8_000, 50, 1_500, 60))
    assert result.available and result.seasonal
    assert result.validation_months == 6
    assert any("últimos 6 meses" in note for note in result.warnings)


def test_serie_sin_movimiento_no_se_prevé():
    history = [(add_months(START, t), Decimal(0)) for t in range(30)]
    assert not forecast_series(history).available


def test_los_importes_salen_redondeados_al_centimo():
    result = forecast_series(_series(36, 3_000, 10, 400, 30))
    for point in result.points:
        assert point.value == point.value.quantize(Decimal("0.01"))
        assert isinstance(point.value, Decimal)
