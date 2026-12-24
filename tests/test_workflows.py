from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.commit_data import main as commit_data, push_with_retries
from scripts.deployment_changes import deployment_required, main as deployment_changes
from scripts.morning_hold import SLOT_SECONDS, TOKYO, main as morning_hold, plan_hold


class CommitTests(unittest.TestCase):
    def test_transient_push_failure_retries_the_same_commit(self):
        runner = Mock(side_effect=[subprocess.CalledProcessError(1, ["git", "push"]), None])
        sleeper = Mock()
        with redirect_stdout(StringIO()):
            push_with_retries(runner, sleeper)
        self.assertEqual([call.args[0] for call in runner.call_args_list], [["git", "push"]] * 2)
        sleeper.assert_called_once_with(5)

    def test_exhausted_push_retries_remain_a_failure(self):
        runner = Mock(side_effect=subprocess.CalledProcessError(1, ["git", "push"]))
        sleeper = Mock()
        with redirect_stdout(StringIO()), self.assertRaises(subprocess.CalledProcessError):
            push_with_retries(runner, sleeper)
        self.assertEqual(runner.call_count, 3)
        self.assertEqual([call.args[0] for call in sleeper.call_args_list], [5, 15])

    def test_push_timeout_is_retried(self):
        runner = Mock(side_effect=[subprocess.TimeoutExpired(["git", "push"], 60), None])
        with redirect_stdout(StringIO()):
            push_with_retries(runner, Mock())
        self.assertEqual(runner.call_count, 2)

    def test_no_generated_changes_do_not_commit_or_push(self):
        with patch("scripts.commit_data.subprocess.run", return_value=Mock(stdout="")) as runner:
            with patch("scripts.commit_data.push_with_retries") as push:
                with redirect_stdout(StringIO()):
                    commit_data()
            runner.assert_called_once_with(["git", "status", "--porcelain", "--", "public/data"], check=True, capture_output=True, text=True)
            push.assert_not_called()


class DeploymentTests(unittest.TestCase):
    def test_push_and_manual_events_always_build(self):
        runner = Mock()
        for event in ("push", "workflow_dispatch"):
            self.assertTrue(deployment_required(event, None, runner))
        runner.assert_not_called()

    def test_completed_update_only_deploys_changed_published_data(self):
        before = "a" * 40
        for result, expected in ((0, False), (1, True)):
            runner = Mock(return_value=Mock(returncode=result))
            self.assertEqual(deployment_required("workflow_run", before, runner), expected)
            runner.assert_called_once_with(["git", "diff", "--quiet", before, "HEAD", "--", "public/data"], check=False)

    def test_missing_trigger_revision_or_git_failure_cannot_be_reported_as_unchanged(self):
        runner = Mock(return_value=Mock(returncode=128, args=["git", "diff"]))
        with self.assertRaises(ValueError):
            deployment_required("workflow_run", None, runner)
        runner.assert_not_called()
        with self.assertRaises(subprocess.CalledProcessError):
            deployment_required("workflow_run", "a" * 40, runner)

    def test_no_change_output_skips_deployment(self):
        with tempfile.TemporaryDirectory() as directory:
            payload = Path(directory) / "event.json"
            output = Path(directory) / "output"
            payload.write_text(json.dumps({"workflow_run": {"head_sha": "a" * 40}}))
            with patch.dict(os.environ, {
                "GITHUB_EVENT_NAME": "workflow_run", "GITHUB_EVENT_PATH": str(payload), "GITHUB_OUTPUT": str(output),
            }):
                with patch("scripts.deployment_changes.deployment_required", return_value=False):
                    with redirect_stdout(StringIO()):
                        deployment_changes()
            self.assertEqual(output.read_text(), "required=false\n")


class MorningHoldTests(unittest.TestCase):
    def at(self, clock, day="2026-12-04"):
        return datetime.fromisoformat(f"{day}T{clock}+09:00")

    def test_overnight_run_without_todays_data_waits_until_the_morning(self):
        slots, until = plan_hold(self.at("01:45:00"), {"2026-12-03"})
        self.assertEqual(datetime.fromtimestamp(until, TOKYO), self.at("07:05:00"))
        # 320 minutes needs 24 slots; the last one is spare.
        self.assertEqual(slots, list(range(1, 26)))
        self.assertGreaterEqual((len(slots) - 1) * SLOT_SECONDS, 320 * 60)

    def test_utc_clock_is_read_as_the_tokyo_service_date(self):
        hold = plan_hold(datetime.fromisoformat("2026-12-03T16:45:00+00:00"), {"2026-12-03"})
        self.assertEqual(hold, plan_hold(self.at("01:45:00"), {"2026-12-03"}))
        self.assertIsNone(plan_hold(datetime.fromisoformat("2026-12-03T16:45:00+00:00"), {"2026-12-04"}))

    def test_no_hold_once_data_is_in_or_the_morning_has_started(self):
        self.assertIsNone(plan_hold(self.at("06:40:00"), {"2026-12-04"}))
        for clock in ("07:05:00", "07:06:00", "12:00:00", "23:30:00"):
            self.assertIsNone(plan_hold(self.at(clock), set()), clock)

    def test_hold_length_is_bounded(self):
        self.assertIsNone(plan_hold(self.at("00:59:59"), set()))
        slots, until = plan_hold(self.at("01:00:00"), set())
        self.assertEqual(len(slots), 29)
        self.assertLessEqual(timedelta(seconds=until - self.at("01:00:00").timestamp()), timedelta(hours=6, minutes=5))
        self.assertEqual(len(plan_hold(self.at("07:04:59"), set())[0]), 2)

    def test_outputs_are_written_only_for_a_hold(self):
        with tempfile.TemporaryDirectory() as directory:
            index, output = Path(directory) / "index.json", Path(directory) / "output"
            index.write_text(json.dumps({"dates": [{"serviceDate": "2026-12-04"}]}))
            output.write_text("")
            with patch.dict(os.environ, {"GITHUB_OUTPUT": str(output)}), redirect_stdout(StringIO()):
                morning_hold(self.at("06:40:00"), index)
                self.assertEqual(output.read_text(), "")
                morning_hold(self.at("06:40:00", "2026-12-05"), index)
            until = int(self.at("07:05:00", "2026-12-05").timestamp())
            self.assertEqual(output.read_text(), f"slots=[1, 2, 3]\nuntil={until}\n")


if __name__ == "__main__":
    unittest.main()
