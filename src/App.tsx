import { useEffect, useMemo, useState } from 'react'
import { HeaderScene, LineStrip, RouteBar } from './LineParts'
import { SeatPlan, layoutMessage, planUnits } from './SeatPlan'
import { loadStaticData, loadHistoryIndex, loadHistoricalData, type HistoryIndex, type StaticData } from './data'
import {
  DEFAULT_RESULT_VISIBILITY,
  formationAtStation,
  shouldDisplayRouteResult,
  type ResultVisibilitySettings,
} from './domain/classification'
import { createScheduledJourneyPlanner } from './domain/journey'
import { searchUpcomingTrains, stationName } from './domain/search'
import {
  formatUpdatedAt,
  getTokyoDate,
  getTokyoTime,
  isLatestStale,
  isTokyoWeekend,
  shiftServiceDate,
  nextScheduledCheck,
} from './domain/time'
import { detectLocale, intlLocale, translate, type MessageKey } from './i18n'
import type {
  FormationDefinition,
  FormationPrediction,
  FormationSummary,
  Locale,
  RouteMatchType,
  ScheduledJourney,
  SearchResult,
  Station,
  TrainService,
} from './types'

const LANGUAGE_STORAGE_KEY = 'shizuoka-cross-seat-radar-language'

const initialLocale = (): Locale => {
  const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
  return stored === 'ja' || stored === 'en' || stored === 'zh-CN' ? stored : detectLocale()
}

const seatMessage: Record<FormationSummary['status'], MessageKey> = {
  full_convertible: 'fullConvertible',
  reclining: 'reclining',
  partial_cross: 'partialCross',
  box_fixed: 'boxFixed',
  all_longitudinal: 'allLongitudinal',
  unknown: 'unknown',
}

const routeMessage: Record<RouteMatchType, MessageKey> = {
  direct: 'routeDirect',
  first_leg: 'routeFirstLeg',
  intermediate_overlap: 'routeIntermediateOverlap',
}

const surchargeMessage = (service: TrainService): MessageKey | null =>
  service.trainType?.code === 'limited_express'
    ? 'limitedExpressNotice'
    : service.trainType?.code === 'home_liner'
      ? 'homeLinerNotice'
      : null

const stopTime = (clock: string | null, dayOffset: number): string =>
  clock === null ? '—' : `${clock}${dayOffset > 0 ? ` (+${dayOffset})` : ''}`

const formationLabel = (summary: FormationSummary): string =>
  summary.currentUnits.length > 0
    ? summary.currentUnits.join(' + ')
    : summary.plannedFamilies.length > 0
      ? summary.plannedFamilies.join(' + ')
      : summary.rawFormation || '—'

const predictionPercent = (prediction: FormationPrediction): number =>
  Math.round(prediction.crossSeatProbability * 100)

const predictionMessage = (prediction: FormationPrediction): MessageKey =>
  prediction.crossSeatProbability >= 0.7
    ? 'predictionLikelyCross'
    : prediction.crossSeatProbability <= 0.3
      ? 'predictionLikelyLongitudinal'
      : 'predictionUncertain'

function PredictionNote({ prediction, locale }: { prediction: FormationPrediction; locale: Locale }) {
  const t = (key: MessageKey, values?: Record<string, string | number>) => translate(locale, key, values)
  const { basis } = prediction
  const formation = prediction.likelyFamilies.join(' + ')
  return (
    <div className="prediction-note">
      <p className="prediction-headline">
        <span className="prediction-badge">{t('predicted')}</span>
        <strong>{t(predictionMessage(prediction), { percent: predictionPercent(prediction) })}</strong>
      </p>
      <p className="prediction-basis">
        {basis.method === 'rotation'
          ? t('predictionRotation', { date: basis.lastSeen, formation })
          : t('predictionBasis', {
              days: basis.observedDays,
              from: basis.trainingFrom,
              to: basis.trainingTo,
              formation,
            })}
      </p>
    </div>
  )
}

interface TrainCardProps {
  result: SearchResult
  summary: FormationSummary
  stations: Station[]
  locale: Locale
  journey: ScheduledJourney | null
  journeyLegSummaries: FormationSummary[]
  definitions: FormationDefinition[]
  /** Changes with every search, so the drawn train rolls in again. */
  searchKey: string
}

function TrainCard({
  result,
  summary,
  stations,
  locale,
  journey,
  journeyLegSummaries,
  definitions,
  searchKey,
}: TrainCardProps) {
  const t = (key: MessageKey, values?: Record<string, string | number>) => translate(locale, key, values)
  const trainDestination = locale === 'zh-CN'
    ? result.service.destinationName.zhCN
    : result.service.destinationName[locale]
  const segmentStartStation = stationName(stations, result.segmentStartStop.stationId, locale)
  const segmentEndStation = stationName(stations, result.segmentEndStop.stationId, locale)
  const displayedFormation = formationLabel(summary)
  const surcharge = surchargeMessage(result.service)
  const direct = result.matchType === 'direct'
  const lastLeg = journey?.legs.at(-1)
  const units = planUnits(summary, definitions)

  return (
    <article className={`train-card train-card-${summary.status}`}>
      <div className="card-main">
        <div className="card-service">
          <div className="time-row">
            <time className="departure-time" dateTime={result.segmentStartStop.departure ?? undefined}>
              {stopTime(result.segmentStartStop.departure, result.segmentStartStop.dayOffset)}
            </time>
            <span className="time-arrow" aria-hidden="true">→</span>
            <time className="arrival-time" dateTime={result.segmentEndStop.arrival ?? undefined}>
              {stopTime(result.segmentEndStop.arrival, result.segmentEndStop.dayOffset)}
            </time>
          </div>
          <div className="service-row">
            <strong>{result.service.trainNumber}</strong>
            <span>{t('forDestination', { station: trainDestination })}</span>
            {surcharge && <span className="surcharge-badge">{t(surcharge)}</span>}
          </div>
          {!direct && (
            <p className="segment-note">
              <span className={`route-kind route-kind-${result.matchType}`}>{t(routeMessage[result.matchType])}</span>
              <span>{t('overlapSegment', { origin: segmentStartStation, destination: segmentEndStation })}</span>
            </p>
          )}
        </div>

        <div className={`seat-status status-${summary.status}`}>
          <span className="status-mark" aria-hidden="true" />
          <div className="seat-body">
            <h3>{t(seatMessage[summary.status])}</h3>
            {(summary.crossSeatCarCount !== null && summary.totalCarCount !== null) || displayedFormation !== '—' ? (
              <p className="seat-meta">
                {summary.crossSeatCarCount !== null && summary.totalCarCount !== null && (
                  <span>{t('carCount', { cross: summary.crossSeatCarCount, total: summary.totalCarCount })}</span>
                )}
                {displayedFormation !== '—' && <strong className="formation-code">{displayedFormation}</strong>}
                {summary.basis === 'planned' && <span className="planned-badge">{t('planned')}</span>}
              </p>
            ) : null}
            {summary.prediction && <PredictionNote prediction={summary.prediction} locale={locale} />}
          </div>
        </div>
      </div>

      {units.length > 0 && (
        <div className="card-plan" key={searchKey}>
          <SeatPlan
            units={units}
            status={summary.status}
            eastbound={result.service.direction === 'eastbound'}
            label={(unit) => t(layoutMessage[unit.layout])}
            badge={summary.status === 'unknown'
              ? <span className="prediction-badge">{t('predicted')}</span>
              : summary.basis === 'planned' && <span className="planned-badge">{t('planned')}</span>}
          />
        </div>
      )}

      {!direct && (
        <section className="complete-route" aria-label={t('fastestWholeRoute')}>
          {journey && lastLeg ? (
            <>
              <p className="journey-summary">
                <span className="journey-title">{t('fastestWholeRoute')}</span>
                <strong>
                  {t('finalArrival', {
                    station: stationName(stations, lastLeg.toStop.stationId, locale),
                    time: stopTime(lastLeg.toStop.arrival, lastLeg.toStop.dayOffset),
                  })}
                </strong>
                <span>{t('transfers', { count: journey.transferCount })}</span>
                <span>{t('totalMinutes', { minutes: journey.durationMinutes })}</span>
              </p>
              <RouteBar journey={journey} summaries={journeyLegSummaries} stations={stations} locale={locale} />
              <ol className="journey-legs">
                {journey.legs.map((leg, index) => {
                  const fromStation = stationName(stations, leg.fromStop.stationId, locale)
                  const toStation = stationName(stations, leg.toStop.stationId, locale)
                  const featured = leg.service.id === journey.featuredServiceId
                  const legSummary = journeyLegSummaries[index]
                  const legStatus = legSummary?.status ?? 'unknown'
                  const legFormation = legSummary ? formationLabel(legSummary) : '—'
                  const legSurcharge = surchargeMessage(leg.service)
                  return (
                    <li className={featured ? 'featured-leg' : ''} key={`${leg.service.id}-${leg.fromStop.stationId}-${leg.toStop.stationId}-${index}`}>
                      <div className="journey-times">
                        <time>{stopTime(leg.fromStop.departure, leg.fromStop.dayOffset)}</time>
                        <span aria-hidden="true">→</span>
                        <time>{stopTime(leg.toStop.arrival, leg.toStop.dayOffset)}</time>
                      </div>
                      <div className="journey-detail">
                        <strong>{fromStation} → {toStation}</strong>
                        <span>{leg.service.trainNumber}</span>
                        {featured && <span className="featured-train-badge">{t('thisTrain')}</span>}
                        {featured && <span>{t('rideMinutes', { minutes: journey.featuredDurationMinutes })}</span>}
                        {legSurcharge && <span className="surcharge-badge">{t(legSurcharge)}</span>}
                      </div>
                      <div className={`journey-seat-category journey-seat-${legStatus}`}>
                        <span className="journey-seat-mark" aria-hidden="true" />
                        <span>{t(seatMessage[legStatus])}</span>
                        {legFormation !== '—' && <strong>{legFormation}</strong>}
                        {legSummary?.basis === 'planned' && (
                          <span className="journey-planned-badge">{t('planned')}</span>
                        )}
                        {legSummary?.prediction && (
                          <span className="journey-prediction-badge">
                            {t('predictionShort', { percent: predictionPercent(legSummary.prediction) })}
                          </span>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </>
          ) : (
            <p className="route-unavailable">{t('noCompleteRoute')}</p>
          )}
        </section>
      )}
    </article>
  )
}

export default function App() {
  const [locale, setLocale] = useState<Locale>(initialLocale)
  const [data, setData] = useState<StaticData | null>(null)
  const [baseData, setBaseData] = useState<StaticData | null>(null)
  const [history, setHistory] = useState<HistoryIndex | null>(null)
  const [chosenDate, setChosenDate] = useState<string | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [origin, setOrigin] = useState('hamamatsu')
  const [destination, setDestination] = useState('shizuoka')
  const [departureTime, setDepartureTime] = useState(getTokyoTime)
  const [resultVisibility, setResultVisibility] = useState<ResultVisibilitySettings>(() => ({
    ...DEFAULT_RESULT_VISIBILITY,
  }))
  const [visibleCount, setVisibleCount] = useState(5)
  const [nowTick, setNowTick] = useState(() => new Date())
  const t = (key: MessageKey, values?: Record<string, string | number>) => translate(locale, key, values)

  useEffect(() => {
    let active = true
    Promise.all([loadStaticData(), loadHistoryIndex()])
      .then(([loaded, index]) => {
        if (active) {
          setData(loaded)
          setBaseData(loaded)
          setHistory(index)
        }
      })
      .catch(() => {
        if (active) setLoadError(true)
      })
    return () => {
      active = false
    }
  }, [])

  const today = getTokyoDate(nowTick)
  const cutoff = shiftServiceDate(today, -29)
  const availableDates = [...new Set([
    ...(history?.dates.map((entry) => entry.serviceDate) ?? []),
    ...(!baseData?.timetable.isFixture && baseData?.timetable.serviceDate ? [baseData.timetable.serviceDate] : []),
  ])].filter((day) => day >= cutoff && day <= today).sort().reverse()
  const selectedDate = chosenDate ?? availableDates[0] ?? today
  const calendarDates = Array.from({ length: 30 }, (_, offset) => shiftServiceDate(today, -offset))
  const historical = !baseData?.timetable.isFixture && selectedDate < today
  const todayUnavailable = !baseData?.timetable.isFixture && !availableDates.includes(today)
  const yesterdayRelease = history?.dates.find((entry) => entry.serviceDate === shiftServiceDate(today, -1))?.firstObservedAt
  const availability = yesterdayRelease
    ? t('releaseEstimate', { time: getTokyoTime(new Date(yesterdayRelease)) })
    : t('nextCheck', { time: nextScheduledCheck(nowTick) })

  useEffect(() => {
    if (!baseData) return
    let active = true
    setHistoryError(false)
    setHistoryLoading(false)
    if (baseData.timetable.isFixture || baseData.timetable.serviceDate === selectedDate) {
      setData(baseData)
    } else {
      const entry = history?.dates.find((item) => item.serviceDate === selectedDate)
      if (entry) {
        setHistoryLoading(true)
        loadHistoricalData(entry, baseData)
          .then((loaded) => { if (active) setData(loaded) })
          .catch(() => { if (active) setHistoryError(true) })
          .finally(() => { if (active) setHistoryLoading(false) })
      }
    }
    return () => { active = false }
  }, [baseData, history, selectedDate])

  useEffect(() => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, locale)
    document.documentElement.lang = locale
    document.title = t('title')
  }, [locale]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(
    () => setVisibleCount(5),
    [origin, destination, departureTime, resultVisibility, selectedDate],
  )

  const sameStation = origin === destination
  const timetableStale = !data?.timetable.isFixture && (data?.timetable.serviceDate !== selectedDate || selectedDate < cutoff || selectedDate > today)
  const selectedWeekend = isTokyoWeekend(new Date(`${selectedDate}T12:00:00+09:00`))
  const alignedLatest =
    data && (data.timetable.isFixture || data.latest?.serviceDate === data.timetable.serviceDate)
      ? data.latest
      : null
  const results = useMemo(
    () => {
      if (!data || sameStation || timetableStale || historyLoading || historyError) return []
      // The archive model describes real diagrams, so fixture timetables get no estimate.
      const formationModel = data.timetable.isFixture ? null : data.formationModel
      const journeyPlanner = createScheduledJourneyPlanner(data.timetable, selectedWeekend)
      return searchUpcomingTrains(
        data.timetable,
        origin,
        destination,
        departureTime,
        selectedWeekend,
      )
        .map((result) => {
          const summary = formationAtStation(
            result.service,
            result.segmentStartStop.stationId,
            data.timetable.stations,
            alignedLatest,
            data.formations.formations,
            formationModel,
          )
          return { result, summary }
        })
        .filter(({ result, summary }) => {
          if (result.matchType === 'direct') {
            return shouldDisplayRouteResult(
              result.matchType,
              summary,
              null,
              resultVisibility,
            )
          }
          return (
            summary.status !== 'all_longitudinal' &&
            (summary.status !== 'unknown' || resultVisibility.showIndirectUnknown)
          )
        })
        .map(({ result, summary }) => {
          const journey = result.matchType === 'direct'
            ? null
            : journeyPlanner.findFastestIncluding(
                origin,
                destination,
                departureTime,
                result.service.id,
                result.segmentStartStop.stationId,
              )
          const journeyLegSummaries = journey?.legs.map((leg) =>
            formationAtStation(
              leg.service,
              leg.fromStop.stationId,
              data.timetable.stations,
              alignedLatest,
              data.formations.formations,
              formationModel,
            ),
          ) ?? []
          return { result, summary, journey, journeyLegSummaries }
        })
        .filter(
          ({ result, summary, journey }) =>
            result.matchType === 'direct' ||
            (
              journey !== null &&
              shouldDisplayRouteResult(
                result.matchType,
                summary,
                journey.featuredDurationMinutes,
                resultVisibility,
              )
            ),
        )
    },
    [
      data,
      origin,
      destination,
      departureTime,
      sameStation,
      nowTick,
      timetableStale,
      selectedWeekend,
      historyLoading,
      historyError,
      alignedLatest,
      resultVisibility,
    ],
  )
  const stale = !historical && isLatestStale(data?.latest ?? null, nowTick)

  const swapStations = () => {
    setOrigin(destination)
    setDestination(origin)
  }

  if (loadError) {
    return (
      <main className="shell state-shell">
        <h1>{t('title')}</h1>
        <p role="alert">{t('dataError')}</p>
      </main>
    )
  }

  if (!data) {
    return (
      <main className="shell state-shell">
        <div className="loading-dot" aria-hidden="true" />
        <p role="status">{t('loading')}</p>
      </main>
    )
  }

  const isDemo = data.timetable.isFixture || data.timetable.source.isMock || data.latest?.source.isMock
  const changedFilters = (Object.keys(DEFAULT_RESULT_VISIBILITY) as (keyof ResultVisibilitySettings)[])
    .filter((key) => key !== 'minimumIndirectMinutes' && resultVisibility[key] !== DEFAULT_RESULT_VISIBILITY[key])
    .length
  const visibleResults = results.slice(0, visibleCount)
  const showsPlanned = visibleResults.some(({ summary, journeyLegSummaries }) =>
    summary.basis === 'planned' || journeyLegSummaries.some((leg) => leg.basis === 'planned'))
  const showsIndirect = visibleResults.some(({ result }) => result.matchType !== 'direct')
  const showsPrediction = visibleResults.some(({ summary, journeyLegSummaries }) =>
    summary.prediction || journeyLegSummaries.some((leg) => leg.prediction))
  const showsPlan = visibleResults.some(({ summary }) => planUnits(summary, data.formations.formations).length > 0)
  const showsSurcharge = visibleResults.some(({ result, journey }) =>
    surchargeMessage(result.service) || journey?.legs.some((leg) => surchargeMessage(leg.service)))
  const filterToggle = (key: Exclude<keyof ResultVisibilitySettings, 'minimumIndirectMinutes'>, label: MessageKey) => (
    <label className="filter-option">
      <input
        type="checkbox"
        checked={resultVisibility[key]}
        onChange={(event) => setResultVisibility((current) => ({ ...current, [key]: event.target.checked }))}
      />
      <span>{t(label)}</span>
    </label>
  )
  const stationOptions = data.timetable.stations.map((station) => (
    <option key={station.id} value={station.id}>
      {stationName(data.timetable.stations, station.id, locale)}
    </option>
  ))

  return (
    <div className="page">
      <header className="site-header">
        <div className="header-copy">
          <p className="eyebrow">
            <span className="line-symbol" aria-hidden="true">CA</span>
            <span>{t('lineName')}</span>
            <span className="corridor-label">{t('corridorLabel')}</span>
          </p>
          <h1>{t('title')}</h1>
        </div>
        <nav className="language-switcher" aria-label="Language">
          {([
            ['ja', '日本語'],
            ['en', 'EN'],
            ['zh-CN', '简中'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={locale === value ? 'active' : ''}
              aria-pressed={locale === value}
              onClick={() => setLocale(value)}
            >
              {label}
            </button>
          ))}
        </nav>
        <HeaderScene />
      </header>

      <main className="shell">
        {isDemo && (
          <aside className="demo-banner" role="note">
            <strong>{t('demoTitle')}</strong>
            <span>{t('demoBody')}</span>
          </aside>
        )}

        <section className="search-panel" aria-label={t('upcoming')}>
          <div className="station-fields">
            <label>
              <span>{t('departureStation')}</span>
              <select value={origin} onChange={(event) => setOrigin(event.target.value)}>
                {stationOptions}
              </select>
            </label>

            <button className="swap-button" type="button" onClick={swapStations} aria-label={t('swap')} title={t('swap')}>
              <span aria-hidden="true">⇄</span>
            </button>

            <label>
              <span>{t('destinationStation')}</span>
              <select value={destination} onChange={(event) => setDestination(event.target.value)}>
                {stationOptions}
              </select>
            </label>
          </div>

          <LineStrip stations={data.timetable.stations} origin={origin} destination={destination} locale={locale} />

          <div className="when-fields">
            <div className="history-date">
              <div className="history-date-label">
                <label htmlFor="schedule-date"><span>{t('serviceDate')}</span></label>
                {!baseData?.timetable.isFixture && (
                  <small id="history-coverage">{t('historyCoverage', { count: availableDates.length })}</small>
                )}
              </div>
              <select id="schedule-date" aria-describedby={!baseData?.timetable.isFixture ? 'history-coverage' : undefined} value={selectedDate} onChange={(event) => setChosenDate(event.target.value)}>
                <option value={today}>{today} · {t('today')}</option>
                {calendarDates.slice(1).map((day) => (
                  <option key={day} value={day} disabled={!availableDates.includes(day)}>
                    {day}{availableDates.includes(day) ? '' : ` · ${t('historyMissing')}`}
                  </option>
                ))}
              </select>
            </div>
            <div className="time-field">
              <label>
                <span>{t('departureTime')}</span>
                <input type="time" value={departureTime} onChange={(event) => setDepartureTime(event.target.value)} />
              </label>
              <button type="button" onClick={() => setDepartureTime(getTokyoTime())}>{t('now')}</button>
            </div>
          </div>

          <details className="result-filters">
            <summary>
              {t('resultFilters')}
              {changedFilters > 0 && <span className="filter-count">{changedFilters}</span>}
            </summary>
            <div className="filter-grid">
              {filterToggle('showDirectLongitudinal', 'showDirectLongitudinal')}
              {filterToggle('showDirectUnknown', 'showDirectUnknown')}
              {filterToggle('showIndirectUnknown', 'showIndirectUnknown')}
              <div className="minimum-ride">
                {filterToggle('requireMinimumIndirectMinutes', 'requireMinimumIndirectRide')}
                <label className="minimum-ride-input">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    aria-label={t('minimumRideMinutes')}
                    value={resultVisibility.minimumIndirectMinutes}
                    disabled={!resultVisibility.requireMinimumIndirectMinutes}
                    onChange={(event) => setResultVisibility((current) => ({
                      ...current,
                      minimumIndirectMinutes: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                    }))}
                  />
                  <span>{t('minutesShort')}</span>
                </label>
              </div>
            </div>
          </details>
        </section>

        {data.latestLoadFailed && <p className="inline-warning" role="alert">{t('latestError')}</p>}
        {todayUnavailable && <p className="inline-warning" role="status">{t('timetableStale')} {availability}</p>}
        {historical && <p className="inline-warning inline-history" role="note">{t('historyBanner', { date: selectedDate })}</p>}

        <section className="results" aria-labelledby="results-title" aria-live="polite">
          <div className="results-heading">
            <h2 id="results-title">{t(historical ? 'historicalTrains' : 'upcoming')}</h2>
            {!sameStation && <span className="result-count">{t('count', { count: results.length })}</span>}
            <span className="freshness">
              {data.latest && t('updated', { time: formatUpdatedAt(data.latest.updatedAt, intlLocale(locale)) })}
              {data.latest?.source.isMock && <span className="mini-badge">{t('fixture')}</span>}
              {stale && <span className="stale-badge">{t('stale')}</span>}
            </span>
          </div>

          {historyError ? (
            <div className="empty-state" role="alert">{t('historyError')}</div>
          ) : historyLoading ? (
            <div className="empty-state">{t('loading')}</div>
          ) : timetableStale ? (
            <div className="empty-state">{t('dateUnavailable')}</div>
          ) : sameStation ? (
            <div className="empty-state">{t('sameStation')}</div>
          ) : results.length === 0 ? (
            <div className="empty-state">{t('noTrains')}</div>
          ) : (
            <div className="train-list">
              {visibleResults.map(({ result, summary, journey, journeyLegSummaries }) => (
                <TrainCard
                  key={result.service.id}
                  result={result}
                  summary={summary}
                  stations={data.timetable.stations}
                  locale={locale}
                  journey={journey}
                  journeyLegSummaries={journeyLegSummaries}
                  definitions={data.formations.formations}
                  searchKey={`${origin}-${destination}-${selectedDate}-${departureTime}`}
                />
              ))}
            </div>
          )}

          {visibleCount < results.length && (
            <button className="show-more" type="button" onClick={() => setVisibleCount((count) => count + 5)}>
              {t('showMore')}
            </button>
          )}
        </section>

        <footer className="site-footer">
          <p className="independent-note">{t('independentNotice')}</p>
          <ul className="footer-notes">
            {showsIndirect && <li>{t('firstLegNote')}</li>}
            {showsPlan && <li>{t('seatPlanNote')}</li>}
            {showsPlanned && <li>{t('plannedWarning')}</li>}
            {showsPrediction && <li>{t('predictionNote')}</li>}
            {showsSurcharge && <li>{t('surchargeNote')}</li>}
          </ul>
          <p className="sources">
            {data.timetable.source.url ? (
              <a href={data.timetable.source.url} target="_blank" rel="noreferrer">
                {t('timetableSource', { source: data.timetable.source.label })}
              </a>
            ) : (
              <span>{t('timetableSource', { source: data.timetable.source.label })}</span>
            )}
            {data.latest && (data.latest.source.url ? (
              <a href={data.latest.source.url} target="_blank" rel="noreferrer">
                {t('formationSource', { source: data.latest.source.label })}
              </a>
            ) : (
              <span>{t('formationSource', { source: data.latest.source.label })}</span>
            ))}
          </p>
        </footer>
      </main>
    </div>
  )
}
