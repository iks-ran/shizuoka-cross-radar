# Shizuoka Cross-Seat Radar

Find trains with cross seats on the JR Tokaido Main Line between Toyohashi and Atami.

**Open the site: <https://iks-ran.github.io/shizuoka-cross-radar/>** (日本語, English, 简体中文)

This is an unofficial guide. It is not affiliated with JR Central, and its orange-and-white theme uses no JR Central logo.

## What it shows

Choose two of the line's 43 stations, a date, and a departure time. The site lists the next trains with:

- The formation at your boarding station, and how many of its cars have cross seats
- Direct trains, plus trains that cover only part of your trip, with the fastest route that uses them
- A separate estimate for trains whose formation isn't known, worked out from where the trainsets ran on earlier days
- A seat plan of each train, drawn from its formation or its estimate, and labeled when it's planned or estimated
- A label on limited expresses and Home Liners, which need an extra ticket
- Filters for seat type and minimum ride time, and the timetables and formations of the last 30 days

## Before you rely on it

- Formations can change at the last minute. "Planned" formations come from the operation tables and may miss a swap.
- An unknown formation stays unknown. Estimates are not confirmations.
- Routes use scheduled times only, with no allowance for delays or the walk between platforms.
- The day's formations come out during the morning, and an update can run late. The site shows when its data was collected.

## Run it locally

You need Node.js 24 or newer and Python 3.10 or newer.

```bash
scripts/bootstrap.sh   # install the locked packages and run the quick checks
npm run dev            # start the site
```

| Command | What it does |
| --- | --- |
| `npm run check:fast` | Python tests, data validation, and frontend tests |
| `npm run verify` | The quick checks, a production build, and a smoke test |
| `npm run preview` | Serves the production build |

## How it works

Python scripts collect the timetable and formations, validate them, and save them as JSON. The React site reads only those files and never contacts the data sources.

```text
src/                  React site, translations, and route search
scripts/              Data collection, validation, and history
public/data/          Collected data that the site reads
data/                 Station list and offline samples
tests/                Python tests
.github/workflows/    Scheduled data updates and GitHub Pages deployment
```

Trainsets work through the diagrams in a nearly fixed order, so a train with no report is estimated from the diagram its trainset ran the day before, or up to seven days back. `scripts/rotation.py` learns that order from the last 30 days. When there's no clear trail, the estimate counts how often each train type ran the diagram instead.

The update workflow runs on a schedule and commits new data. If a source fails or its data doesn't pass validation, the last good data stays. The site is deployed again whenever the data changes or something is pushed to `main`.

## Deploy your own copy

1. In **Settings → Pages**, set **Source** to **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions → Variables**, add the repository variables you need.
3. Push to `main`, or run **Deploy GitHub Pages** from the Actions tab.

| Variable | Default | Purpose |
| --- | --- | --- |
| `FORMATION_SOURCE` | `fixture` | `tokaido-shizuoka` collects real data. The default replaces the current data with offline samples. |
| `OPERATION_REVISION` | `202603` | The operation-table revision, which must match the current timetable. Estimates start over when it changes, because the diagram order does too |
| `MORNING_HOLD` | on | `off` stops an overnight update from waiting until 07:05 JST to collect the new day's data |

To collect data by hand:

```bash
python3 -m scripts.update_data --source tokaido-shizuoka --operation-revision 202603
python3 -m scripts.validation
```

Read the next section before you collect real data.

## Data sources

- [JR Central conventional-line train information](https://traininfo.jr-central.co.jp/zairaisen/train_information.html?line=10001): train numbers, stops, and times
- [Tokaido Line Shizuoka Area Operation Information](https://tokaido-unyo-shizuoka.com/unyo/202603/): formations and operation tables
- [Yulog](https://yulog.app/unyo/): the original provider of the current formations, which the site above shows with permission
- [Cabinet Office of Japan](https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html): national holidays

Tokaido Line Shizuoka Area Operation Information publishes no explicit licence for reusing its data. Before you collect real data, confirm permission, attribution, and an acceptable request frequency with its maintainer and, for the current formations, with Yulog.
