import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { labelRows } from './LineParts'
import { SeatPlan, planUnits } from './SeatPlan'
import type { FormationDefinition, FormationPrediction, FormationSummary } from './types'

const definition = (family: string, carCount: number, layout: FormationDefinition['layout'], verified = true): FormationDefinition => ({
  family,
  series: family,
  carCount,
  crossSeatCarCount: layout === 'longitudinal' ? 0 : carCount,
  layout,
  verified,
  evidenceUrl: null,
})

const definitions = [
  definition('K', 2, 'convertible'),
  definition('W', 2, 'longitudinal'),
  definition('V', 2, 'box_fixed'),
  definition('X', 3, 'convertible', false),
]

const summary = (fields: Partial<FormationSummary>): FormationSummary => ({
  status: 'unknown',
  basis: 'unknown',
  currentUnits: [],
  plannedFamilies: [],
  rawFormation: null,
  crossSeatCarCount: null,
  totalCarCount: null,
  ...fields,
})

const prediction: FormationPrediction = {
  crossSeatProbability: 0.9,
  likelyFamilies: ['K', 'W'],
  basis: { method: 'rotation', lastSeen: '2026-12-25' },
}

describe('planUnits', () => {
  it('uses the reported units before the planned ones', () => {
    const reported = summary({ status: 'partial_cross', basis: 'current', currentUnits: ['W6', 'K2'], plannedFamilies: ['V'] })
    expect(planUnits(reported, definitions).map((unit) => unit.code)).toEqual(['W6', 'K2'])
    const planned = summary({ status: 'box_fixed', basis: 'planned', plannedFamilies: ['V'] })
    expect(planUnits(planned, definitions)).toEqual([{ code: 'V', layout: 'box_fixed', cars: 2 }])
  })

  it('draws an unknown formation only from an estimate', () => {
    expect(planUnits(summary({}), definitions)).toEqual([])
    expect(planUnits(summary({ prediction }), definitions).map((unit) => unit.code)).toEqual(['K', 'W'])
  })

  it('draws nothing when any unit is unverified or not on file', () => {
    expect(planUnits(summary({ status: 'full_convertible', currentUnits: ['K2', 'X1'] }), definitions)).toEqual([])
    expect(planUnits(summary({ status: 'full_convertible', currentUnits: ['K2', 'Z1'] }), definitions)).toEqual([])
  })
})

describe('SeatPlan', () => {
  it('draws every car with its own kind of seats', () => {
    const units = planUnits(summary({ status: 'partial_cross', basis: 'current', currentUnits: ['W6', 'K2'] }), definitions)
    const { container } = render(<SeatPlan units={units} status="partial_cross" eastbound label={(unit) => unit.layout} />)
    const cars = [...container.querySelectorAll('.plan-body')].map((body) => body.parentElement!)
    expect(cars).toHaveLength(4)
    expect(cars.filter((car) => car.querySelector('.plan-seat'))).toHaveLength(2)
    expect(cars.filter((car) => car.querySelector('.plan-bench'))).toHaveLength(2)
    expect(container.querySelector('.seat-plan')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('labelRows', () => {
  it('moves a change-station name down when it would touch the one before it', () => {
    expect(labelRows([])).toEqual([])
    expect(labelRows([20, 80])).toEqual([0, 0])
    expect(labelRows([40, 46, 90])).toEqual([0, 1, 0])
    expect(labelRows([40, 46, 50])).toEqual([0, 1, 2])
  })
})
