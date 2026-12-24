# Shizuoka Cross-Seat Radar

A mobile-first static website for finding trains with transverse seating on the JR Tokaido Main Line between Toyohashi and Atami.

The current release combines JR Central's individual-train timetable with dated formation assignments displayed by Tokaido Line Shizuoka Area Operation Information. Both are normalized server-side into checked-in static JSON, with historical pairs retained for 30 days; the browser never contacts either source.

## Features

- Departure station, destination station, and departure-time search across all 43 corridor stations
- JR Central-inspired orange-and-white passenger-information theme with a clear independent-service disclosure and no copied logo assets
- Direct trains sharing the selected corridor, plus first-leg and intermediate-overlap trains unless their overlap formation is confirmed as longitudinal-only
- Earliest-arrival complete scheduled itineraries for first-leg and intermediate-overlap results, constrained to use the displayed train
- Formation and seat category at the boarding station of every feeder, featured, and onward itinerary leg
- Result filters for direct longitudinal, direct unknown, indirect unknown, and minimum featured-train ride time
- Formation-at-boarding display and conservative cross-seat classification
- Separately labeled cross-seat probabilities for unknown formations, learned from the 30-day archive
- Limited express and Home Liner labels with an extra-ticket notice; complete routes never use them as connecting trains
- Japanese, English, and Simplified Chinese UI
- Asia/Tokyo date, time, and freshness logic
- Date selection across a rolling 30-day archive, automatic historical fallback, and publication estimates
- Static JSON data with no browser-side requests to source websites
- Atomic Python generation that preserves the last good snapshot on failure
- GitHub Actions workflows for periodic data updates and GitHub Pages deployment

## Project structure

```text
src/                         React UI, localization, and domain logic
public/data/                 Generated static JSON consumed by the browser
data/corridor.json           Static corridor station IDs and localized names
data/fixtures/               Fixture source data and offline adapter samples
scripts/                     Python adapters, generators, and validators
tests/                       Python unit tests
.github/workflows/           Data update and Pages deployment workflows
```

The browser reads only:

- `public/data/timetable.json`
- `public/data/formations.json`
- `public/data/latest.json`
- `public/data/history-index.json`
- `public/data/formation-model.json` (optional; prediction counts derived from the archive)
- The selected `public/data/history/YYYY-MM-DD-<content-hash>.json` bundle

`timetable.json` contains station calls, JR Central's train type, and optional operating-diagram segments. `latest.json` maps operating diagrams to current units, and `formations.json` describes the seating layout of each verified formation family. `formation-model.json` counts, for each operating diagram, how many archived days it ran with each formation family.

### History and midnight availability

The date selector defaults to today when available, otherwise to the most recent available date within the last 30 JST calendar days. Historical searches use the selected day's timetable and formations with the entered clock time, and are explicitly labeled as past-day reference information. They do not stand in for today's assignments or automatically interpret 00:30 as yesterday's overnight continuation. Manual date selection remains in place until changed or the page is reloaded.

The updater fetches each existing feed once, normalizes matching dates that pass the existing coverage checks, and retains a paired immutable bundle per day. The index is published after all referenced bundles are validated and written; obsolete previously indexed bundles are removed afterward. Failed reads or validation preserve published data. The browser loads only the selected bundle. Current snapshot files remain available for compatibility.

The index records `firstObservedAt` only when an updater first obtains a valid pair for that same JST date, and preserves it across later updates. Imported past dates have no fabricated release time. When today is missing, the page estimates availability from yesterday's first observation if recorded; otherwise it displays the next half-hour scheduled check using separate wording. Neither message guarantees source publication or GitHub Actions completion. Reload the page to pick up newly published data.

GitHub starts far fewer scheduled runs than the half-hour cron asks for, and on some days none between the early hours and the afternoon. When a scheduled run lands between 01:00 and 07:05 JST and today's assignments are not out yet, it refreshes as usual, then holds until 07:05 JST and refreshes once more. Pages deploys after the whole run, so a held run publishes both refreshes at about 07:10. The hold uses `ubuntu-slim` jobs of at most 15 minutes. These are free in a public repository; in a private one they count against the Actions allowance: replaying the runs from September 1 to December 24, 2026 gives about 5,000–6,200 one-CPU minutes per 30 days, or $10–12.50 at the $0.002 list rate. Set the repository Actions variable `MORNING_HOLD` to `off` to disable it. A day with no overnight run still depends on GitHub's next scheduled run; starting `workflow_dispatch` from an outside scheduler removes that dependency, and manual runs never wait behind a hold.

The updater also backfills missing dates from validated timetable/formation pairs in Git history, using a full checkout. It reads both files from the same commit, takes the newest valid collected pair for each missing service date, and preserves existing archive entries and release observations. No new source is required. To recover from a fetched remote history locally, run `git fetch origin main`, then `python3 -m scripts.backfill_history --ref origin/main`. This changes only the archive, not the compatibility snapshots. Imported pairs have no fabricated first-release time.

The selector shows all 30 calendar dates with unrecorded dates disabled and an explicit coverage count. Dates older than the archive in this repository's first commit cannot be recovered from its history. Dates with only formation data and no matching official timetable remain unavailable. To seed just the saved pair without reading Git history, run `python3 -m scripts.update_data --seed-history`. Older snapshots are not relabeled to fill gaps.

## Run locally

Requirements:

- Node.js 24 or a compatible current release
- Python 3.10+

Bootstrap the locked dependencies and verify the local baseline:

```bash
scripts/bootstrap.sh
```

Start the development server:

```bash
npm run dev
```

Open the local URL printed by Vite.

Run the fast feedback loop:

```bash
npm run check:fast
```

Run full acceptance, including a production-preview smoke test:

```bash
npm run verify
```

Preview the production build:

```bash
npm run preview
```

## Regenerate data

Generate the fully offline fixture pair:

```bash
python3 -m scripts.update_data --source fixture
python3 -m scripts.validation
```

After source permission and request frequency have been approved, generate the real pair:

```bash
python3 -m scripts.update_data --source tokaido-shizuoka --operation-revision 202603
python3 -m scripts.validation
```

Generation validates the entire payload before atomically replacing an existing output. A failed update leaves the last successful JSON untouched. Every archive publication also regenerates `formation-model.json`.

The Actions updater passes `--allow-unavailable`. A valid response with no published formation assignments or matching timetable date leaves a validated saved real pair unchanged and reports "waiting for publication" in the run summary. The regular CLI remains strict unless this flag is supplied. Malformed responses, insufficient current-day timetable or operation-mapping coverage, exhausted network retries, and invalid saved snapshots fail the update. Empty or incomplete historical timetable dates are unavailable rather than invented.

Requests to the existing feeds use a 30-second timeout and at most three attempts for temporary network errors, HTTP 408/429, or selected HTTP 5xx responses. Retry delays are 5 and 15 seconds; a numeric `Retry-After` can extend a delay up to 60 seconds. Permanent HTTP errors and malformed JSON fail immediately. No additional source is enabled.

## Deploy to GitHub Pages

1. Push this project to a GitHub repository whose default branch is `main`.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Push to `main`, or run **Deploy GitHub Pages** manually from the Actions tab.

The Vite build uses relative asset and data paths, so no repository name needs to be hardcoded. The deployment workflow runs Python tests, JSON validation, frontend tests, and `npm run build` before publishing `dist/`.

The data workflow is scheduled every 30 minutes and supports manual dispatch. GitHub may delay or drop scheduled triggers, so this is an intended interval rather than a completion guarantee. Its default `FORMATION_SOURCE` is `fixture`, so it is idempotent and performs no source-site network request. When `FORMATION_SOURCE=tokaido-shizuoka`, the same validated update refreshes `timetable.json` from JR Central and `latest.json` from the Tokaido Shizuoka current-assignment JSON, joined through the configured `OPERATION_REVISION`. The legacy value `yulog` is accepted temporarily as a rollout alias but resolves to the Tokaido Shizuoka endpoint; the updater makes no direct Yulog request. If either source or validation fails, neither last-good snapshot is replaced. Valid changes are committed by `github-actions[bot]`; the same commit can be pushed up to three times with 5/15-second delays, and exhausted retries fail without rebasing or force-pushing.

The Pages workflow listens for successful completion of the updater because commits pushed with `GITHUB_TOKEN` do not trigger another push workflow. It compares `public/data` against the updater's starting revision and skips the build and deployment when published data did not change. Pushes to `main` and manual Pages runs always run full verification and build.

## Data status

The checked-in `timetable.json` contains 43-station services from JR Central and identifies itself with `source.id=jr-central` and `isFixture=false`. The checked-in `latest.json` identifies Tokaido Shizuoka with `source.id=tokaido-shizuoka` and `isMock=false`. A timetable is used only for its matching selected Tokyo service date; a previous-day snapshot is explicitly historical. The archive rolls forward with validated collected pairs; inspect `public/data/history-index.json` for its current recorded dates. First-release observations remain unset for historical imports.

The exact 763M feeder regression uses four unchanged services from the September 9, 2026 snapshot, saved in `data/fixtures/journey-763m.sample.json`. Daily integration checks still verify the changing published timetable and every planned indirect itinerary. The 1.5-second performance limit includes planner construction and full bulk planning; parsed stop times are reused within each planner.

Passenger services that cannot be joined to a published operating diagram remain visible with an unknown formation. Attach and detach stations split operation segments so the formation shown at boarding reflects the applicable part of the trip.

JR Central remains authoritative for every displayed station time. The operation tables contribute diagram IDs and formation metadata only, so a conflicting operation-table time never replaces the official timetable time.

A complete current assignment always takes precedence. If no current assignment exists for any diagram in a displayed segment, the site may fall back to an exact planned family only when the operation table uniquely identifies every diagram in that segment. The current operation assets support this for `U` (315 series) and `F` (373 series); mixed families such as `313(T/N/S)` are deliberately omitted. Partial or malformed current coverage stays unknown instead of mixing current and planned data. Planned results are visibly labeled and warn that substitutions may not be reflected. An unverified planned family may be named, but its seat classification and car counts remain unknown.

Search results are chronological by departure from the displayed overlap segment. Direct trains remain visible regardless of seating. A first-leg or intermediate-overlap train is shown only when its formation is not confirmed longitudinal-only and an end-to-end scheduled itinerary can include that train. Unknown formations remain eligible as possible cross-seat trains.

For every displayed indirect train, the browser computes the earliest-arrival itinerary from the selected origin and time to the selected destination that boards that train at the card's displayed overlap start. Complete routes rank by earliest destination arrival, then latest origin departure, then fewer transfers, then less transfer waiting. This avoids choosing an unnecessarily early feeder when a later train catches the same featured service. The planner may use feeder and onward trains or transfer before the featured train's terminal when that arrives sooner. Feeder and onward route profiles are calculated once per query and reused across matching trains, while formation-filtered candidates are omitted before journey planning. Connections are accepted when the next scheduled departure is at or after arrival. Platform walking time, delays, and guaranteed connections are not available and are explicitly excluded from the calculation.

Every itinerary leg is classified independently using the formation at that leg's boarding station. The result controls can hide confirmed longitudinal direct trains, unknown direct trains, or unknown indirect trains. A fourth optional control requires a user-entered minimum number of scheduled minutes aboard the featured indirect train; waiting and time aboard its feeder or onward trains do not count. The three visibility controls default on and the duration requirement defaults off.

Verified formation metadata currently classifies K/L/S as convertible cross seating, F (373 series, 3 cars) as rotating reclining seating, V as semi/box cross seating, and W/T/N/U as longitudinal, all from the Tokaido Shizuoka formation list (`train_form_list_202603.js`). Rotating reclining cars count as cross-seat cars; coupled with longitudinal units they form partial cross seating. Unrecognized families stay unknown.

### Train types and surcharges

The JR Central adapter records each service's published train type as `trainType` (`local`, `rapid`, `limited_express`, `home_liner`, or `other` for an unrecognized name, plus the localized name). Limited expresses (特急) and Home Liners (ＨＬ) need a ticket in addition to the fare, so their cards and itinerary legs carry an extra-ticket label. They remain visible as direct, first-leg, or intermediate-overlap results, and can be the featured train of a complete route, but the planner never uses them as feeder or onward connections. Per-section Home Liner boarding rules and fares are not modeled. An `other` type gets no label and is not assumed to need a surcharge.

`trainType` is optional: archived bundles collected before October 27, 2026 lack it, so those dates show no surcharge labels and their route planning can still use surcharge trains as connections until they leave the 30-day window.

### Predictions for unknown formations

When a displayed segment is unknown because one or more of its operating diagrams has no parsed current assignment, the card can show a separately labeled estimate of the chance of cross seats. The model is a per-diagram frequency count: for each diagram it records how many archived days it ran with each formation family (for example `A22`: T 23, N 5, S 2 days). Diagrams reported today keep their reported family; each unreported diagram contributes its archived frequencies, diagrams are treated as independent, and the probability is normalized over outcomes whose seating is verified. Estimates are withheld when any unreported diagram has fewer than three observed days or when most outcomes have unverified seating.

The card states the probability, the number of recorded days and their date range, and the most frequent formation, and labels the estimate as unconfirmed. At least 70% reads "Probably cross seats", at most 30% reads "Probably longitudinal", and anything between reads "Could go either way". The seat status stays unknown, so the existing unknown-seating filters and indirect-result rules apply unchanged.

`publish_history` rebuilds `formation-model.json` after every archive publication, so it follows the rolling 30-day window, and `python3 -m scripts.validation` fails if the published model differs from what the published archive produces. To rebuild it manually, run `python3 -m scripts.formation_model`. No additional source is used.

A rolling backtest on Git-history snapshots from September 25 to October 27, 2026 (training on the 30 preceding days and hiding each known segment's assignment) scored 87.6% cross/no-cross accuracy with a Brier score of 0.088. "Likely cross" segments actually had cross seats 92% of the time, "likely longitudinal" 7%, and "uncertain" 46%. In the September 28 – October 27 archive, about 15% of unknown segment-days (roughly ten per day) qualify. The rest were services without an operating diagram (JR East through trains, Odoriko, Sunrise, and Ogaki-depot services), which have no training data, and F (373 series) assignments, which have been classified directly as rotating reclining seating since October 27.

## Real source adapters

The real-data mode uses four read-only feeds and is not enabled by default:

- **Tokaido Line Shizuoka Area Operation Information, current assignments**: the site's operation pages load dated `diagram → formation` data with `GET https://tokaido-unyo-shizuoka.com/json/unyo/unyo-data-current.json`. The adapter normalizes assignments and change expressions such as `W5/W8→U1`.
- **Tokaido Line Shizuoka Area Operation Information, operation tables**: versioned 2026 CSV assets map operating diagrams to train numbers, service-day rules, partner diagrams, and attach/detach markers.
- **JR Central conventional-line train information**: the official individual-train JSON supplies current-day train numbers, destinations, station calls, and scheduled times.
- **Cabinet Office national-holiday CSV**: the official calendar selects the correct weekday, Saturday, holiday, and special-day operation rows.

No POST/reporting request is used. Adapter tests use local samples and never contact source sites.

The Tokaido Shizuoka pages state that their current-assignment display uses Yulog-provided data with permission. The site does not publish an explicit machine-data reuse license, and its permission to display upstream data does not necessarily grant downstream republication rights. Before enabling real mode, confirm permission, attribution, and acceptable request frequency with the site maintainer and, for the mirrored assignments, the original provider. Then set the repository Actions variable `FORMATION_SOURCE` to `tokaido-shizuoka` and keep `OPERATION_REVISION` aligned with the published timetable revision. Keep the visible source attribution and conservative stale/unknown behavior.

Fixture mode remains available for offline development. It marks both snapshots as mocked, and the UI restores the demonstration warning automatically.

## Visual theme

The visual theme takes its color direction from JR Central's published description of orange and white as its long-established corporate colors. The interface uses those colors as an independent visual reference; it does not reproduce the JR Central logo or claim official affiliation.

## Source references

- [JR Central 315 series design and corporate-color description](https://railway.jr-central.co.jp/315s/)
- [Yulog – Shizuoka Operation Status (upstream provenance; not called directly)](https://yulog.app/unyo/)
- [Tokaido Line Shizuoka Area Operation Information, March 2026](https://tokaido-unyo-shizuoka.com/unyo/202603/)
- [JR Central conventional-line train information](https://traininfo.jr-central.co.jp/zairaisen/train_information.html?line=10001)
- [Cabinet Office national holidays](https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html)
