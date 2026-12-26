export type Locale = 'ja' | 'en' | 'zh-CN'

export interface LocalizedName {
  ja: string
  en: string
  zhCN: string
}

export interface Station {
  id: string
  order: number
  name: LocalizedName
}

export interface Stop {
  stationId: string
  arrival: string | null
  departure: string | null
  dayOffset: number
}

export interface OperationSegment {
  fromStationId: string
  toStationId: string
  diagramIds: string[]
  plannedFormations?: Array<{
    diagramId: string
    family: string
  }>
}

export interface TrainType {
  code: 'local' | 'rapid' | 'limited_express' | 'home_liner' | 'other'
  name: LocalizedName
}

export interface TrainService {
  id: string
  trainNumber: string
  destinationStationId: string
  destinationName: LocalizedName
  direction: 'eastbound' | 'westbound'
  serviceDays: Array<'all' | 'weekday' | 'weekend'>
  stops: Stop[]
  operationSegments: OperationSegment[]
  /** JR Central train type; absent in archived bundles collected before it was recorded. */
  trainType?: TrainType
}

export interface TimetableData {
  schemaVersion: 1
  timeZone: 'Asia/Tokyo'
  serviceDate: string | null
  updatedAt: string | null
  source: DataSource
  isFixture: boolean
  /** Operation-table revision (YYYYMM); absent in bundles collected before it was recorded. */
  operationRevision?: string
  stations: Station[]
  services: TrainService[]
}

export interface DataSource {
  id: string
  label: string
  url: string | null
  isMock: boolean
}

export type SeatLayout = 'convertible' | 'reclining' | 'box_fixed' | 'longitudinal' | 'unknown'
export type SeatStatus =
  | 'full_convertible'
  | 'reclining'
  | 'partial_cross'
  | 'box_fixed'
  | 'all_longitudinal'
  | 'unknown'

export interface FormationDefinition {
  family: string
  series: string
  carCount: number | null
  crossSeatCarCount: number | null
  layout: SeatLayout
  verified: boolean
  evidenceUrl: string | null
}

export interface FormationsData {
  schemaVersion: 1
  timeZone: 'Asia/Tokyo'
  verifiedAt: string
  formations: FormationDefinition[]
}

export interface LatestAssignment {
  diagramId: string
  rawFormation: string
  currentUnits: string[]
  parseStatus: 'parsed' | 'unknown'
}

export interface LatestData {
  schemaVersion: 1
  timeZone: 'Asia/Tokyo'
  serviceDate: string
  updatedAt: string
  source: DataSource
  assignments: LatestAssignment[]
}

export type RouteMatchType = 'direct' | 'first_leg' | 'intermediate_overlap'

export interface SearchResult {
  service: TrainService
  segmentStartStop: Stop
  segmentEndStop: Stop
  matchType: RouteMatchType
  departureMinutes: number
  arrivalMinutes: number
}

export interface ScheduledJourneyLeg {
  service: TrainService
  fromStop: Stop
  toStop: Stop
  departureMinutes: number
  arrivalMinutes: number
}

export interface ScheduledJourney {
  legs: ScheduledJourneyLeg[]
  departureMinutes: number
  arrivalMinutes: number
  transferCount: number
  durationMinutes: number
  featuredServiceId: string
  featuredDurationMinutes: number
}

export interface FormationModelDiagram {
  diagramId: string
  observedDays: number
  outcomes: Array<{
    families: string[]
    days: number
  }>
}

/** One date's unreported diagrams, estimated from where trainsets ran on earlier dates. */
export interface RotationDay {
  serviceDate: string
  diagrams: Array<{
    diagramId: string
    lastSeen: string
    outcomes: Array<{
      families: string[]
      probability: number
    }>
  }>
}

export interface FormationModelData {
  schemaVersion: 1
  timeZone: 'Asia/Tokyo'
  method: 'diagram-frequency'
  minimumObservedDays: number
  trainingDates: string[]
  diagrams: FormationModelDiagram[]
  /** Absent in files published before rotation estimates existed. */
  rotation?: RotationDay[]
}

export interface FormationPrediction {
  crossSeatProbability: number
  likelyFamilies: string[]
  /** Frequency is named when any diagram of the train had no trail to follow. */
  basis:
    | { method: 'rotation'; lastSeen: string }
    | { method: 'frequency'; observedDays: number; trainingFrom: string; trainingTo: string }
}

export interface FormationSummary {
  status: SeatStatus
  basis: 'current' | 'planned' | 'unknown'
  currentUnits: string[]
  plannedFamilies: string[]
  rawFormation: string | null
  crossSeatCarCount: number | null
  totalCarCount: number | null
  /** Archive-based estimate for an unknown segment; never changes status. */
  prediction?: FormationPrediction
}
