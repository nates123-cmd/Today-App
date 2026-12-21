import { describe, it, expect } from 'vitest'
import { gateState, weekdayOf } from '../supabase/functions/today-gate/gate.js'

const MON = '2026-12-21'
const SAT = '2026-12-26'

describe('weekdayOf', () => {
  it('reads the calendar weekday, not a shifted one', () => {
    expect(weekdayOf(MON)).toBe(1)
    expect(weekdayOf(SAT)).toBe(6)
  })
})

describe('gateState', () => {
  it('weekday with nothing named is closed', () => {
    const g = gateState(MON, [])
    expect(g.open).toBe(false)
    expect(g.why).toBe('none_named')
  })

  it('weekend with nothing named is open', () => {
    expect(gateState(SAT, []).open).toBe(true)
  })

  it('weekend with musts named still gates', () => {
    expect(gateState(SAT, [{ label: 'a', done: false }]).open).toBe(false)
  })

  it('all done opens', () => {
    const g = gateState(MON, [{ label: 'a', done: true }, { label: 'b', done: true }])
    expect(g.open).toBe(true)
    expect(g.why).toBe('all_done')
  })

  it('next is the worst open must, else the first open by position', () => {
    const musts = [
      { label: 'b', position: 1, done: false },
      { label: 'a', position: 0, done: true },
      { label: 'c', position: 2, done: false, worst: true },
    ]
    expect(gateState(MON, musts).next.label).toBe('c')
    musts[2].done = true
    expect(gateState(MON, musts).next.label).toBe('b')
  })
})
