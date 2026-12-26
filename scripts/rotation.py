"""Estimate unreported diagrams by following trainsets from day to day.

Trainsets work through the diagrams in a nearly fixed order: whatever ran A22 one
day almost always runs A23 the next. The order is learned from the archive, then
each unreported diagram is traced back to the last trainset reported on that path.
"""
from __future__ import annotations

import re
from collections import Counter
from datetime import date, timedelta
from typing import Any

# A trainset's previous report is one day back, or two when nobody reported it in between.
STEP_DAYS = (1, 2)
MAXIMUM_DAYS_BACK = 7
# A trail must explain more than this share of the outcome to replace the frequency count.
MINIMUM_TRACED_SHARE = 0.5
FAMILY_PATTERN = re.compile(r"^([A-Z]+)")

# Units by diagram, by service date.
Reports = dict[str, dict[str, tuple[str, ...]]]
# For each diagram, how often (earlier diagram, days earlier) held the same trainset.
Order = dict[str, Counter[tuple[str, int]]]


def unit_families(units: tuple[str, ...] | list[str]) -> tuple[str, ...]:
    # Unit numbers rotate daily; the family decides the seating layout.
    return tuple(sorted(FAMILY_PATTERN.match(unit).group(1) for unit in units))


def _shift(day: str, days: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


def learn_order(reports: Reports) -> Order:
    """Count which diagram each trainset came from, one coupled formation per report."""
    diagram_by_unit: dict[str, dict[str, str]] = {}
    for day, diagrams in reports.items():
        for diagram_id, units in diagrams.items():
            for unit in units:
                diagram_by_unit.setdefault(unit, {})[day] = diagram_id
    order: Order = {}
    for day, diagrams in reports.items():
        for diagram_id, units in diagrams.items():
            for unit in units:
                for step in STEP_DAYS:
                    earlier = diagram_by_unit[unit].get(_shift(day, -step))
                    if earlier is not None:
                        order.setdefault(diagram_id, Counter())[earlier, step] += 1 / len(units)
                        break
    return order


def trace_back(
    diagram_id: str, day: str, reports: Reports, order: Order,
) -> Counter[tuple[str, tuple[str, ...]]]:
    """Weigh the (date, units) reports that lead to this diagram on this day.

    Each step keeps some weight for an unseen change of order, so the total stays
    below 1. A trainset already reported elsewhere on the day itself is ruled out.
    """
    reported_today = {unit for units in reports.get(day, {}).values() for unit in units}
    found: Counter[tuple[str, tuple[str, ...]]] = Counter()
    unreported = [Counter() for _ in range(MAXIMUM_DAYS_BACK + 1)]
    unreported[0][diagram_id] = 1.0
    for days_back, positions in enumerate(unreported):
        for position, weight in positions.items():
            sources = order.get(position, {})
            total = sum(sources.values()) + 1
            for (earlier, step), count in sources.items():
                if days_back + step > MAXIMUM_DAYS_BACK:
                    continue
                seen_on = _shift(day, -days_back - step)
                share = weight * count / total
                units = reports.get(seen_on, {}).get(earlier)
                if units is None:
                    unreported[days_back + step][earlier] += share
                elif reported_today.isdisjoint(units):
                    found[seen_on, units] += share
    return found


def estimate_day(day: str, diagram_ids: set[str], reports: Reports, minimum_days: int) -> list[dict[str, Any]]:
    """Estimate the unreported diagrams of one date from earlier dates only.

    Reports from the date itself only rule trainsets out. Diagrams without a clear
    trail are left out, so the caller falls back to the frequency count.
    """
    earlier = {other: diagrams for other, diagrams in reports.items() if other < day}
    known = {**earlier, day: reports.get(day, {})}
    order = learn_order(earlier)
    estimates = []
    for diagram_id in sorted(diagram_ids - known[day].keys(), key=lambda value: int(value[1:])):
        counts = Counter(
            unit_families(diagrams[diagram_id]) for diagrams in earlier.values() if diagram_id in diagrams
        )
        observed = sum(counts.values())
        found = trace_back(diagram_id, day, known, order)
        traced = sum(found.values())
        if observed < minimum_days or traced <= MINIMUM_TRACED_SHARE:
            continue
        outcomes: Counter[tuple[str, ...]] = Counter()
        for (_, units), share in found.items():
            outcomes[unit_families(units)] += share
        for families, days in counts.items():
            outcomes[families] += (1 - traced) * days / observed
        estimates.append({
            "diagramId": diagram_id,
            "lastSeen": max(found, key=lambda report: (found[report], report))[0],
            "outcomes": [
                {"families": list(families), "probability": round(probability, 3)}
                for families, probability in sorted(outcomes.items(), key=lambda item: (-item[1], item[0]))
                if round(probability, 3) > 0
            ],
        })
    return estimates
