import type { ReactNode } from 'react'
import type { MessageKey } from './i18n'
import type { FormationDefinition, FormationSummary, SeatLayout } from './types'

type KnownLayout = Exclude<SeatLayout, 'unknown'>
export interface PlanUnit { code: string; layout: KnownLayout; cars: number }

const familyOf = (code: string) => /^([A-Z]+)/.exec(code)?.[1]

/** The units to draw, or none when the formation is unknown and there is no estimate. */
export const planUnits = (summary: FormationSummary, definitions: FormationDefinition[]): PlanUnit[] => {
  const codes = summary.status !== 'unknown'
    ? (summary.currentUnits.length > 0 ? summary.currentUnits : summary.plannedFamilies)
    : summary.prediction?.likelyFamilies ?? []
  const units: PlanUnit[] = []
  for (const code of codes) {
    const found = definitions.find((definition) => definition.family === familyOf(code))
    if (!found?.verified || !found.carCount || found.layout === 'unknown') return []
    units.push({ code, layout: found.layout, cars: found.carCount })
  }
  return units
}

export const layoutMessage: Record<KnownLayout, MessageKey> = {
  convertible: 'planConvertible',
  reclining: 'planReclining',
  box_fixed: 'planBox',
  longitudinal: 'planLongitudinal',
}

// Sizes in drawing units, which are pixels when the card is wide enough.
const CAR = 118
const HEIGHT = 44
const SEAT_PITCH = 7.4
const SEAT_WIDTH = 6.2
const WALL = 5
const UNIT_GAP = 10

function Car({ layout, x, eastbound }: { layout: KnownLayout; x: number; eastbound: boolean }) {
  const doorWidth = CAR * 0.1
  const doors = layout === 'reclining' ? [0.1, 0.9] : [0.19, 0.5, 0.81]
  const edges = [3, ...doors.flatMap((door) => [door * CAR - doorWidth / 2 - 1, door * CAR + doorWidth / 2 + 1]), CAR - 3]
  const bays = Array.from({ length: doors.length + 1 }, (_, i) => [edges[i * 2], edges[i * 2 + 1]])
  const depth = (HEIGHT - WALL * 2) * 0.2
  const seatRows = [WALL, WALL + depth + 0.8, HEIGHT - WALL - depth * 2 - 0.8, HEIGHT - WALL - depth]
  const benchRows = [WALL - 0.6, HEIGHT - WALL - depth * 1.1 + 0.6]

  return (
    <g transform={`translate(${x} 0)`}>
      <rect className="plan-body" x="0.75" y="0.75" width={CAR - 1.5} height={HEIGHT - 1.5} rx="4" />
      {doors.map((door) => [0, HEIGHT - 1.5].map((y) => (
        <rect key={`${door}-${y}`} className="plan-door" x={door * CAR - doorWidth / 2} y={y} width={doorWidth} height="1.5" />
      )))}
      {bays.map(([start, end], bay) => {
        const length = end - start
        if (layout === 'longitudinal') {
          return benchRows.map((y) => (
            <rect key={`${bay}-${y}`} className="plan-bench" x={start} y={y} width={length} height={depth * 1.1} rx="1.2" />
          ))
        }
        const count = Math.max(1, Math.floor(length / SEAT_PITCH))
        const step = length / count
        const width = Math.min(SEAT_WIDTH, step - 1)
        return Array.from({ length: count }, (_, i) => {
          const left = start + step * i + (step - width) / 2
          // Box seats face each other in pairs; the others face the way the train goes.
          const backAtLeft = layout === 'box_fixed' ? i % 2 === 0 : eastbound
          return seatRows.map((y) => (
            <g key={`${bay}-${i}-${y}`}>
              <rect className="plan-seat" x={left} y={y} width={width} height={depth} rx="1.1" />
              <rect className="plan-back" x={backAtLeft ? left : left + width - 1.5} y={y} width="1.5" height={depth} rx="0.7" />
            </g>
          ))
        })
      })}
    </g>
  )
}

interface SeatPlanProps {
  units: PlanUnit[]
  status: FormationSummary['status']
  eastbound: boolean
  label: (unit: PlanUnit) => string
  badge?: ReactNode
}

/**
 * The train from above, with Atami on the right and the sea side at the bottom.
 * It repeats what the card says in words, so screen readers skip it.
 */
export function SeatPlan({ units, status, eastbound, label, badge }: SeatPlanProps) {
  if (units.length === 0) return null
  let end = 0
  const placed = units.map((unit) => {
    const start = end
    end += unit.cars * CAR + UNIT_GAP
    return { unit, start }
  })
  const width = end - UNIT_GAP
  const share = (unit: PlanUnit, index: number) =>
    `${((unit.cars * CAR + (index < units.length - 1 ? UNIT_GAP : 0)) / width) * 100}%`

  return (
    <div className={`seat-plan plan-${status}${eastbound ? '' : ' plan-westbound'}`} aria-hidden="true">
      <div className="plan-track">
        <svg viewBox={`0 0 ${width} ${HEIGHT}`} width="100%" style={{ maxWidth: width }}>
          {placed.map(({ unit, start }, index) => (
            <g key={`${unit.code}-${index}`}>
              {index > 0 && (
                <rect className="plan-coupler" x={start - UNIT_GAP} y={HEIGHT / 2 - 1.5} width={UNIT_GAP} height="3" />
              )}
              {Array.from({ length: unit.cars }, (_, car) => (
                <Car key={car} layout={unit.layout} x={start + car * CAR} eastbound={eastbound} />
              ))}
            </g>
          ))}
        </svg>
      </div>
      <div className="plan-foot">
        <p className="plan-labels" style={{ maxWidth: width }}>
          {placed.map(({ unit }, index) => (
            <span key={`${unit.code}-${index}`} style={{ width: share(unit, index) }}>
              <strong>{unit.code}</strong> {label(unit)}
            </span>
          ))}
        </p>
        {badge}
      </div>
    </div>
  )
}
