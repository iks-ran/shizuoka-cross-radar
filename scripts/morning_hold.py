"""Plan a wait for the morning publication after an overnight refresh ran too early.

GitHub starts far fewer scheduled runs than the cron asks for, so the run that
lands overnight may be the only one before the afternoon. This keeps that run
open until today's assignments are normally out, instead of ending it empty.
"""
from __future__ import annotations

import json
import math
import os
from datetime import datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo


TOKYO = ZoneInfo("Asia/Tokyo")
# Just after the source's 07:00 update. Every run recorded after 06:31 JST found the day's data.
READY_AT = time(7, 5)
# Bounds the runner time one night can use; earlier runs end as before.
LONGEST_HOLD = timedelta(hours=6, minutes=5)
# One-CPU runners stop a job at 15 minutes, so the hold is a chain of shorter jobs.
SLOT_SECONDS = 810


def plan_hold(now: datetime, archived_dates: set[str]) -> tuple[list[int], int] | None:
    """Return the job slots and the epoch second to wait for, or None to finish now."""
    now = now.astimezone(TOKYO)
    ready = datetime.combine(now.date(), READY_AT, TOKYO)
    remaining = ready - now
    if now.date().isoformat() in archived_dates or not timedelta(0) < remaining <= LONGEST_HOLD:
        return None
    # One spare slot covers a slot lost to a runner failure; unused slots exit at once.
    count = math.ceil(remaining.total_seconds() / SLOT_SECONDS) + 1
    return list(range(1, count + 1)), int(ready.timestamp())


def main(now: datetime | None = None, index_path: Path = Path("public/data/history-index.json")) -> None:
    index = json.loads(index_path.read_text(encoding="utf-8"))
    hold = plan_hold(now or datetime.now(TOKYO), {entry["serviceDate"] for entry in index["dates"]})
    if hold is None:
        print("No morning hold needed")
        return
    slots, until = hold
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as handle:
        handle.write(f"slots={json.dumps(slots)}\nuntil={until}\n")
    print(f"Today's data is not out yet; refreshing again at {READY_AT:%H:%M} JST")


if __name__ == "__main__":
    main()
