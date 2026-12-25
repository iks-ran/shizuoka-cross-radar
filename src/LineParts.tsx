import { stationName } from './domain/search'
import type { FormationSummary, Locale, ScheduledJourney, Station } from './types'

/** Mt Fuji and the coast in the header's own greys, with a small train that rolls in along its bottom edge. */
export function HeaderScene() {
  return (
    <div className="header-scene" aria-hidden="true">
      <svg className="header-land" viewBox="0 0 420 78" width="420" height="78">
        <circle cx="138" cy="27" r="12" fill="#fdd9bf" />
        <path d="M0 78V66Q40 50 88 60T176 58T262 62T420 52V78Z" fill="#f1f3f3" />
        <path d="M92 78C150 68 182 40 208 13L215 9 223 12 231 8 239 13C266 42 300 68 358 78Z" fill="#dfe4e5" />
        <path d="M208 13L215 9 223 12 231 8 239 13 254 29 244 27 238 35 229 27 221 37 213 28 205 35 193 29Z" fill="#fff" />
        <path d="M0 78V71Q30 66 60 71T120 71T180 71T240 71T300 71T360 71T420 71V78Z" fill="#e3edf0" />
      </svg>
      <HeaderTrain />
    </div>
  )
}

function HeaderTrain() {
  return (
    <svg className="header-train" viewBox="0 0 252 24" width="252" height="24">
      {[0, 1, 2].map((car) => (
        <g key={car} transform={`translate(${car * 84} 0)`}>
          <path d={car === 0 ? 'M8 2H82V19H2V12Q3 4 8 2Z' : car === 2 ? 'M1 2H75Q80 4 81 12V19H1Z' : 'M1 2H82V19H1Z'} fill="#eceff0" stroke="#8b979a" />
          <path d={car === 0 ? 'M2 14.5H82V17H2Z' : car === 2 ? 'M1 14.5H81V17H1Z' : 'M1 14.5H82V17H1Z'} fill="#f87b22" />
          {[19, 45].map((x) => <rect key={x} x={x} y="5.5" width="17" height="6.5" rx="1" fill="#4b5b5f" />)}
          {[11, 38, 65].map((x) => <rect key={x} x={x} y="4.5" width="6" height="14" fill="#fff" stroke="#b7c0c2" strokeWidth=".8" />)}
          {car === 0 && <path d="M5 5.5H8.5V11.5H3Q3.4 7.5 5 5.5Z" fill="#242424" />}
          {car === 2 && <path d="M75 5.5H78Q79.6 7.5 80 11.5H75Z" fill="#242424" />}
          {[14, 21, 62, 69].map((x) => <circle key={x} cx={x} cy="21" r="2.6" fill="#4b4b4b" />)}
        </g>
      ))}
    </svg>
  )
}

const orderOf = (stations: Station[], id: string): number =>
  stations.find((station) => station.id === id)?.order ?? 0

interface LineStripProps {
  stations: Station[]
  origin: string
  destination: string
  locale: Locale
}

/** The whole line with the chosen trip marked on it. The station menus say the same in words. */
export function LineStrip({ stations, origin, destination, locale }: LineStripProps) {
  const last = stations.length - 1
  if (last < 1) return null
  const from = (orderOf(stations, origin) / last) * 100
  const to = (orderOf(stations, destination) / last) * 100

  return (
    <div className="line-strip" aria-hidden="true">
      <div className="line-track">
        {stations.map((station) => <i key={station.id} style={{ left: `${(station.order / last) * 100}%` }} />)}
        <b style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />
        <em className="line-from" style={{ left: `${from}%` }} />
        <em className="line-to" style={{ left: `${to}%` }} />
      </div>
      <p>
        <span>{stationName(stations, stations[0].id, locale)}</span>
        <span>{stationName(stations, stations[last].id, locale)}</span>
      </p>
    </div>
  )
}

/** Names closer than this, in percent of the bar, go on separate rows. */
const LABEL_SPACE = 34

/** The first row on which each change-station name has room. */
export const labelRows = (positions: number[]): number[] => {
  const lastOnRow: number[] = []
  return positions.map((position) => {
    let row = lastOnRow.findIndex((last) => position - last >= LABEL_SPACE)
    if (row < 0) row = lastOnRow.length
    lastOnRow[row] = position
    return row
  })
}

interface RouteBarProps {
  journey: ScheduledJourney
  summaries: FormationSummary[]
  stations: Station[]
  locale: Locale
}

/** One bar for each train of a route, over the part of the trip it covers. The list below says the same in words. */
export function RouteBar({ journey, summaries, stations, locale }: RouteBarProps) {
  const start = orderOf(stations, journey.legs[0].fromStop.stationId)
  const length = Math.abs(orderOf(stations, journey.legs[journey.legs.length - 1].toStop.stationId) - start)
  if (length === 0) return null
  const at = (id: string) => (Math.abs(orderOf(stations, id) - start) / length) * 100
  const changes = journey.legs.slice(1).map((leg) => ({ id: leg.fromStop.stationId, x: at(leg.fromStop.stationId) }))
  const rows = labelRows(changes.map((change) => change.x))

  return (
    <div className="route-bar" style={{ height: `${26 + (Math.max(-1, ...rows) + 1) * 14}px` }} aria-hidden="true">
      {journey.legs.map((leg, index) => {
        const from = at(leg.fromStop.stationId)
        const width = at(leg.toStop.stationId) - from
        const featured = leg.service.id === journey.featuredServiceId
        return (
          <span
            key={`${leg.service.id}-${leg.fromStop.stationId}`}
            className={`route-bar-leg bar-${summaries[index]?.status ?? 'unknown'}${featured ? ' bar-featured' : ''}`}
            style={{ left: `${from}%`, width: `${width}%` }}
          >
            {width > 14 && leg.service.trainNumber}
          </span>
        )
      })}
      {changes.map(({ id, x }, index) => (
        <small key={id} className={x > 75 ? 'bar-end' : x < 25 ? 'bar-start' : ''} style={{ left: `${x}%`, top: `${24 + rows[index] * 14}px` }}>
          {stationName(stations, id, locale)}
        </small>
      ))}
    </div>
  )
}
