"""Formation estimates learned from the validated daily archive.

Each date's unreported diagrams are estimated from trainset rotation. Per-diagram
frequencies cover the diagrams that rotation can't. The browser uses both only to
label unknown segments; they never replace a current or planned formation.
"""
from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from datetime import date
from pathlib import Path
from typing import Any

from .rotation import estimate_day, unit_families
from .validation import DIAGRAM_PATTERN, ValidationError

MODEL_FILENAME = "formation-model.json"
METHOD = "diagram-frequency"
MINIMUM_OBSERVED_DAYS = 3


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValidationError(message)


def _same_revision(first: str | None, second: str | None) -> bool:
    # Dates archived before the revision was recorded are taken to match.
    return first is None or second is None or first == second


def build_formation_model(root: Path) -> dict[str, Any]:
    """Estimate each archived date and count each diagram's formation families.

    Diagram numbers and their order change with the operation revision, so a date
    only learns from dates of its own revision, and the counts cover the newest one.
    """
    index_path = root / "history-index.json"
    entries = json.loads(index_path.read_text())["dates"] if index_path.exists() else []
    reports: dict[str, dict[str, tuple[str, ...]]] = {}
    revisions: dict[str, str | None] = {}
    scheduled: dict[str, set[str]] = {}
    for entry in sorted(entries, key=lambda item: item["serviceDate"]):
        bundle = json.loads((root / entry["path"]).read_text())
        day = entry["serviceDate"]
        revisions[day] = bundle["timetable"].get("operationRevision")
        reports[day] = {
            assignment["diagramId"]: tuple(assignment["currentUnits"])
            for assignment in bundle["latest"]["assignments"]
            if assignment["parseStatus"] == "parsed"
        }
        scheduled[day] = {
            diagram_id
            for service in bundle["timetable"]["services"]
            for segment in service["operationSegments"]
            for diagram_id in segment["diagramIds"]
        }

    def comparable(day: str) -> dict[str, dict[str, tuple[str, ...]]]:
        return {other: reports[other] for other in reports if _same_revision(revisions[other], revisions[day])}

    training = comparable(max(reports)) if reports else {}
    counts: dict[str, Counter[tuple[str, ...]]] = {}
    for assignments in training.values():
        for diagram_id, units in assignments.items():
            counts.setdefault(diagram_id, Counter())[unit_families(units)] += 1
    diagrams = []
    for diagram_id in sorted(counts, key=lambda value: int(value[1:])):
        outcomes = sorted(counts[diagram_id].items(), key=lambda item: (-item[1], item[0]))
        diagrams.append({
            "diagramId": diagram_id,
            "observedDays": sum(days for _, days in outcomes),
            "outcomes": [{"families": list(families), "days": days} for families, days in outcomes],
        })
    return {
        "schemaVersion": 1,
        "timeZone": "Asia/Tokyo",
        "method": METHOD,
        "minimumObservedDays": MINIMUM_OBSERVED_DAYS,
        "trainingDates": sorted(training),
        "diagrams": diagrams,
        "rotation": [
            {"serviceDate": day, "diagrams": estimate_day(day, scheduled[day], comparable(day), MINIMUM_OBSERVED_DAYS)}
            for day in reports
        ],
    }


def _require_date(value: Any, message: str) -> None:
    try:
        date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(message) from exc


def _require_families(outcome: Any) -> None:
    families = outcome.get("families") if isinstance(outcome, dict) else None
    _require(
        isinstance(families, list) and bool(families)
        and all(isinstance(family, str) and re.fullmatch(r"[A-Z]+", family) for family in families),
        "invalid model outcome families",
    )


def _validate_rotation(rotation: Any) -> None:
    _require(isinstance(rotation, list), "model rotation must be a list")
    days = [entry.get("serviceDate") if isinstance(entry, dict) else None for entry in rotation]
    for day in days:
        _require_date(day, "rotation dates must be ISO dates")
    _require(days == sorted(set(days)), "rotation dates must be sorted and unique")
    for entry in rotation:
        estimates = entry.get("diagrams")
        _require(isinstance(estimates, list), "rotation diagrams must be a list")
        seen: set[str] = set()
        for estimate in estimates:
            diagram_id = estimate.get("diagramId") if isinstance(estimate, dict) else None
            _require(isinstance(diagram_id, str) and DIAGRAM_PATTERN.fullmatch(diagram_id) is not None, "invalid rotation diagram id")
            _require(diagram_id not in seen, f"duplicate rotation diagram {diagram_id}")
            seen.add(diagram_id)
            _require_date(estimate.get("lastSeen"), "rotation lastSeen must be an ISO date")
            _require(estimate["lastSeen"] < entry["serviceDate"], "rotation must follow earlier dates only")
            outcomes = estimate.get("outcomes")
            _require(isinstance(outcomes, list) and bool(outcomes), "rotation outcomes are required")
            total = 0.0
            for outcome in outcomes:
                _require_families(outcome)
                probability = outcome.get("probability")
                _require(
                    isinstance(probability, (int, float)) and not isinstance(probability, bool) and 0 < probability <= 1,
                    "invalid rotation probability",
                )
                total += probability
            _require(abs(total - 1) < 0.02, "rotation probabilities must sum to 1")


def validate_formation_model(model: Any) -> None:
    _require(isinstance(model, dict), f"{MODEL_FILENAME} must be an object")
    _require(model.get("schemaVersion") == 1, f"{MODEL_FILENAME} schemaVersion must be 1")
    _require(model.get("timeZone") == "Asia/Tokyo", f"{MODEL_FILENAME} timezone must be Asia/Tokyo")
    _require(model.get("method") == METHOD, f"{MODEL_FILENAME} method is unsupported")
    minimum = model.get("minimumObservedDays")
    _require(isinstance(minimum, int) and not isinstance(minimum, bool) and minimum >= 1, "invalid minimumObservedDays")
    training_dates = model.get("trainingDates")
    _require(isinstance(training_dates, list), "trainingDates must be a list")
    try:
        parsed = [date.fromisoformat(day) for day in training_dates]
    except (TypeError, ValueError) as exc:
        raise ValidationError("trainingDates must be ISO dates") from exc
    _require(parsed == sorted(set(parsed)), "trainingDates must be sorted and unique")
    diagrams = model.get("diagrams")
    _require(isinstance(diagrams, list), "model diagrams must be a list")
    seen: set[str] = set()
    for diagram in diagrams:
        _require(isinstance(diagram, dict), "model diagram must be an object")
        diagram_id = diagram.get("diagramId")
        _require(isinstance(diagram_id, str) and DIAGRAM_PATTERN.fullmatch(diagram_id) is not None, "invalid model diagram id")
        _require(diagram_id not in seen, f"duplicate model diagram {diagram_id}")
        seen.add(diagram_id)
        observed = diagram.get("observedDays")
        _require(isinstance(observed, int) and 1 <= observed <= len(training_dates), "invalid observedDays")
        outcomes = diagram.get("outcomes")
        _require(isinstance(outcomes, list) and outcomes, "model outcomes are required")
        total = 0
        for outcome in outcomes:
            _require_families(outcome)
            days = outcome.get("days")
            _require(isinstance(days, int) and not isinstance(days, bool) and days >= 1, "invalid model outcome days")
            total += days
        _require(total == observed, "model outcome days must sum to observedDays")
    if "rotation" in model:
        _validate_rotation(model["rotation"])


def validate_model_matches_archive(root: Path) -> None:
    """The published model must be exactly what the published archive produces."""
    path = root / MODEL_FILENAME
    if not (root / "history-index.json").exists():
        return
    _require(path.exists(), f"{MODEL_FILENAME} is missing; run python3 -m scripts.formation_model")
    model = json.loads(path.read_text())
    validate_formation_model(model)
    expected = build_formation_model(root)
    if "rotation" not in model:
        # Published before rotation estimates existed; the next data update adds them.
        del expected["rotation"]
    _require(
        model == expected,
        f"{MODEL_FILENAME} does not match the archive; run python3 -m scripts.formation_model",
    )


def publish_formation_model(root: Path, writer) -> dict[str, Any]:
    model = build_formation_model(root)
    writer(model, root / MODEL_FILENAME, validate_formation_model)
    return model


def main() -> None:
    from .history import validate_archive
    from .update_data import write_json_atomically

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("public/data"))
    args = parser.parse_args()
    validate_archive(args.data_dir)
    model = publish_formation_model(args.data_dir, write_json_atomically)
    print(
        f"Wrote {MODEL_FILENAME} from {len(model['trainingDates'])} archived dates "
        f"covering {len(model['diagrams'])} diagrams."
    )


if __name__ == "__main__":
    main()
