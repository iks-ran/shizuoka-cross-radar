import copy
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from scripts.formation_model import MODEL_FILENAME, validate_formation_model, validate_model_matches_archive
from scripts.history import publish_history
from scripts.rotation import estimate_day, learn_order
from scripts.update_data import write_json_atomically
from scripts.validation import ValidationError, validate_timetable

DAYS = [f"2026-10-{day}" for day in range(16, 28)]
TODAY = DAYS[-1]
# Four trainsets work A21, A22, A23, A24 in turn.
UNITS = ("T1", "S2", "T3", "N4")


def rotating(days=DAYS, units=UNITS, first=21):
    return {
        day: {f"A{first + (position + number) % len(units)}": (unit,) for position, unit in enumerate(units)}
        for number, day in enumerate(days)
    }


def outcome(estimates, diagram_id):
    return next((item["outcomes"][0]["families"] for item in estimates if item["diagramId"] == diagram_id), None)


class RotationTests(unittest.TestCase):
    def estimate(self, reports, *diagram_ids, day=TODAY):
        return estimate_day(day, set(diagram_ids), reports, 3)

    def test_order_counts_a_coupled_formation_once_per_day(self):
        order = learn_order({DAYS[0]: {"A83": ("K1", "W2")}, DAYS[1]: {"A84": ("W2", "K1")}})
        self.assertEqual(order, {"A84": {("A83", 1): 1.0}})

    def test_unreported_diagram_gets_the_trainset_from_the_previous_day(self):
        reports = rotating()
        expected = {diagram: [units[0][0]] for diagram, units in reports[TODAY].items()}
        del reports[TODAY]
        estimates = self.estimate(reports, *expected)
        self.assertEqual({item["diagramId"]: item["outcomes"][0]["families"] for item in estimates}, expected)
        self.assertEqual({item["lastSeen"] for item in estimates}, {DAYS[-2]})
        for item in estimates:
            self.assertAlmostEqual(sum(entry["probability"] for entry in item["outcomes"]), 1, places=2)

    def test_trail_continues_through_days_without_a_report(self):
        reports = rotating()
        diagram, (unit,) = next(item for item in reports[TODAY].items() if item[1] == ("S2",))
        reports[TODAY] = {}
        for day in DAYS[-3:-1]:
            reports[day] = {key: units for key, units in reports[day].items() if units != ("S2",)}
        estimate = self.estimate(reports, diagram)[0]
        self.assertEqual((estimate["outcomes"][0]["families"], estimate["lastSeen"]), (["S"], DAYS[-4]))

    def test_diagram_that_is_never_reported_does_not_break_the_trail(self):
        reports = {day: {key: units for key, units in items.items() if key != "A22"} for day, items in rotating().items()}
        diagram, units = "A23", reports[TODAY].pop("A23")
        self.assertEqual(outcome(self.estimate(reports, diagram, "A22"), diagram), [units[0][0]])
        self.assertIsNone(outcome(self.estimate(reports, "A22"), "A22"))

    def test_trainset_reported_elsewhere_today_is_ruled_out(self):
        reports = rotating()
        diagram = next(key for key, units in reports[TODAY].items() if units == ("S2",))
        reports[TODAY] = {"A99": ("S2",)}
        self.assertEqual(self.estimate(reports, diagram), [])

    def test_later_days_never_change_an_estimate(self):
        reports = rotating()
        day = DAYS[6]
        reports[day] = {}
        full = estimate_day(day, {"A21", "A22"}, reports, 3)
        self.assertEqual(len(full), 2)
        self.assertEqual(full, estimate_day(day, {"A21", "A22"}, {key: reports[key] for key in DAYS[:7]}, 3))

    def test_short_history_and_a_broken_order_give_no_estimate(self):
        short = rotating(DAYS[-3:])
        short[TODAY] = {}
        self.assertEqual(self.estimate(short, "A21", "A22"), [])
        # Every day's trainsets are new, so there is nothing to follow.
        unlinked = {day: {"A21": (f"T{number}",)} for number, day in enumerate(DAYS[:-1])}
        self.assertEqual(self.estimate(unlinked, "A21"), [])


class PublishedRotationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.timetable = json.loads(Path("public/data/timetable.json").read_text())
        self.timetable.pop("operationRevision", None)
        self.timetable["services"] = self.timetable["services"][:1]
        self.latest = json.loads(Path("public/data/latest.json").read_text())

    def pair(self, day, assignments, revision=None, scheduled=("A21", "A22", "A23", "A24")):
        timetable, latest = copy.deepcopy(self.timetable), copy.deepcopy(self.latest)
        timetable["serviceDate"] = latest["serviceDate"] = day
        if revision:
            timetable["operationRevision"] = revision
        timetable["services"][0]["operationSegments"] = [{
            "fromStationId": timetable["services"][0]["stops"][0]["stationId"],
            "toStationId": timetable["services"][0]["stops"][-1]["stationId"],
            "diagramIds": list(scheduled),
        }]
        latest["assignments"] = [
            {"diagramId": key, "rawFormation": "/".join(units), "currentUnits": list(units), "parseStatus": "parsed"}
            for key, units in assignments.items()
        ]
        return timetable, latest

    def publish(self, pairs):
        now = datetime(2026, 10, 27, 12, 0, tzinfo=ZoneInfo("Asia/Tokyo"))
        publish_history(self.root, pairs, now, write_json_atomically)
        validate_model_matches_archive(self.root)
        return json.loads((self.root / MODEL_FILENAME).read_text())

    def test_each_date_lists_only_its_scheduled_unreported_diagrams(self):
        reports = rotating()
        missing = reports[TODAY].pop("A23")
        model = self.publish([self.pair(day, reports[day]) for day in DAYS])
        self.assertEqual([entry["serviceDate"] for entry in model["rotation"]], DAYS)
        self.assertEqual([len(entry["diagrams"]) for entry in model["rotation"]], [0] * 11 + [1])
        self.assertEqual(outcome(model["rotation"][-1]["diagrams"], "A23"), [missing[0][0]])

    def test_new_revision_learns_its_order_from_scratch(self):
        old, new = rotating(DAYS[:6]), rotating(DAYS[6:], units=("N4", "T3", "S2", "T1"))
        expected = {}
        for day in (DAYS[6], DAYS[7], TODAY):
            expected[day], new[day] = new[day], {}
        model = self.publish(
            [self.pair(day, old[day], "202603") for day in DAYS[:6]]
            + [self.pair(day, new[day], "202703") for day in DAYS[6:]],
        )
        by_day = {entry["serviceDate"]: entry["diagrams"] for entry in model["rotation"]}
        # The old order must not leak into the first days of the new one.
        self.assertEqual((by_day[DAYS[6]], by_day[DAYS[7]]), ([], []))
        self.assertEqual(
            {item["diagramId"]: item["outcomes"][0]["families"] for item in by_day[TODAY]},
            {diagram: [units[0][0]] for diagram, units in expected[TODAY].items()},
        )
        self.assertEqual(model["trainingDates"], DAYS[6:])
        self.assertTrue(all(diagram["observedDays"] == 3 for diagram in model["diagrams"]))

    def test_dates_from_before_the_revision_was_recorded_still_count(self):
        reports = rotating()
        reports[TODAY] = {}
        model = self.publish([
            self.pair(day, reports[day], "202603" if day == TODAY else None) for day in DAYS
        ])
        self.assertEqual(len(model["rotation"][-1]["diagrams"]), 4)
        self.assertEqual(model["trainingDates"], DAYS)

    def test_file_without_rotation_is_accepted_until_the_next_update(self):
        reports = rotating()
        reports[TODAY] = {}
        model = self.publish([self.pair(day, reports[day]) for day in DAYS])
        path = self.root / MODEL_FILENAME
        del model["rotation"]
        path.write_text(json.dumps(model))
        validate_model_matches_archive(self.root)
        self.assertIn("rotation", self.publish([]))

    def test_changed_rotation_fails_archive_consistency(self):
        reports = rotating()
        reports[TODAY] = {}
        model = self.publish([self.pair(day, reports[day]) for day in DAYS])
        model["rotation"][-1]["diagrams"][0]["outcomes"][0]["families"] = ["U"]
        (self.root / MODEL_FILENAME).write_text(json.dumps(model))
        with self.assertRaisesRegex(ValidationError, "does not match the archive"):
            validate_model_matches_archive(self.root)

    def test_validation_rejects_malformed_rotation(self):
        reports = rotating()
        reports[TODAY] = {}
        valid = self.publish([self.pair(day, reports[day]) for day in DAYS])
        validate_formation_model(valid)
        last = lambda model: model["rotation"][-1]["diagrams"]
        mutations = [
            lambda m: m.update(rotation={}),
            lambda m: m["rotation"].reverse(),
            lambda m: m["rotation"][-1].update(serviceDate="today"),
            lambda m: m["rotation"][-1].update(diagrams=None),
            lambda m: last(m)[0].update(diagramId="B21"),
            lambda m: last(m).append(copy.deepcopy(last(m)[0])),
            lambda m: last(m)[0].update(lastSeen=TODAY),
            lambda m: last(m)[0].update(lastSeen=None),
            lambda m: last(m)[0].update(outcomes=[]),
            lambda m: last(m)[0]["outcomes"][0].update(families=["t"]),
            lambda m: last(m)[0]["outcomes"][0].update(probability=0),
            lambda m: last(m)[0]["outcomes"][0].update(probability=0.2),
        ]
        for mutate in mutations:
            model = copy.deepcopy(valid)
            mutate(model)
            with self.assertRaises(ValidationError):
                validate_formation_model(model)

    def test_operation_revision_is_optional_but_validated(self):
        timetable, _ = self.pair(TODAY, {})
        validate_timetable(timetable)
        validate_timetable({**timetable, "operationRevision": "202703"})
        for invalid in (None, 202703, "2027-03"):
            with self.assertRaisesRegex(ValidationError, "operationRevision"):
                validate_timetable({**timetable, "operationRevision": invalid})


if __name__ == "__main__":
    unittest.main()
