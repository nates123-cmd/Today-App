import { describe, it, expect } from 'vitest'
import * as M from '../src/lib/boardModel.js'

const at = (iso) => new Date(iso + 'T12:00:00')

describe('time', () => {
  it('formats 12-hour times', () => {
    expect(M.fmtTime(540)).toBe('9:00 AM')
    expect(M.fmtTime(12 * 60)).toBe('12:00 PM')
    expect(M.fmtTime(13 * 60 + 15)).toBe('1:15 PM')
    expect(M.fmtHour(14 * 60)).toBe('2 PM')
  })
  it('snaps a drop to 15 minutes and keeps the block inside the day', () => {
    expect(M.startFromY(M.yOf(9 * 60 + 7), 30)).toBe(9 * 60)
    expect(M.startFromY(-500, 30)).toBe(M.DAY_START)
    expect(M.startFromY(99999, 60)).toBe(M.DAY_END - 60)
  })
  it('stretches from the bottom without moving the start', () => {
    expect(M.resizeBottom(600, 30, 31)).toEqual({ start: 600, dur: 60 })
    expect(M.resizeBottom(600, 30, -500)).toEqual({ start: 600, dur: M.MIN_BLOCK })
    expect(M.resizeBottom(M.DAY_END - 60, 30, 600)).toEqual({ start: M.DAY_END - 60, dur: 60 })
  })
  it('stretches from the top without moving the end', () => {
    expect(M.resizeTop(600, 60, -30)).toEqual({ start: 570, dur: 90 })
    expect(M.resizeTop(600, 60, 500)).toEqual({ start: 645, dur: 15 })
    expect(M.resizeTop(M.DAY_START + 15, 60, -600)).toEqual({ start: M.DAY_START, dur: 75 })
  })
  it('guesses a length', () => {
    expect(M.defaultDuration(1, false)).toBe(30)
    expect(M.defaultDuration(1, true)).toBe(45)
    expect(M.defaultDuration(3, true)).toBe(90)
    expect(M.defaultDuration(9, true)).toBe(120)
  })
  it('round-trips the decimal hour placed_blocks stores', () => {
    expect(M.hourToMin(11.75)).toBe(705)
    expect(M.minToHour(705)).toBe(11.75)
  })
  it('lays overlapping meetings out in columns', () => {
    const cols = M.meetingColumns([
      { id: 'a', start: 540, dur: 60 },
      { id: 'b', start: 555, dur: 30 },
      { id: 'c', start: 570, dur: 30 },
      { id: 'd', start: 660, dur: 30 },
    ])
    const by = Object.fromEntries(cols.map((m) => [m.id, [m.col, m.cols]]))
    expect(by.a).toEqual([0, 3])
    expect(by.b).toEqual([1, 3])
    expect(by.c).toEqual([2, 3])
    // Not touching the others: full width again.
    expect(by.d).toEqual([0, 1])
    // A column is reused once the meeting in it has ended.
    const reuse = M.meetingColumns([{ id: 'a', start: 540, dur: 60 }, { id: 'b', start: 540, dur: 15 }, { id: 'c', start: 570, dur: 30 }])
    expect(Object.fromEntries(reuse.map((m) => [m.id, m.col]))).toEqual({ a: 0, b: 1, c: 1 })
  })
  it('flags a meeting that overlaps an earlier one', () => {
    const laps = M.markOverlaps([{ start: 600, dur: 60 }, { start: 630, dur: 30 }, { start: 660, dur: 30 }]).map((m) => m.lap)
    expect(laps).toEqual([false, true, false])
  })
})

describe('days', () => {
  // 2026-12-01 is a Tuesday.
  const tue = at('2026-12-01')
  it('sorts due dates into the Reminders filters', () => {
    expect(M.sectionOf('2026-11-28', tue)).toBe('today') // overdue folds into today
    expect(M.sectionOf('2026-12-01', tue)).toBe('today')
    expect(M.sectionOf('2026-12-02', tue)).toBe('tom')
    expect(M.sectionOf('2026-12-05', tue)).toBe('week')
    expect(M.sectionOf('2026-12-06', tue)).toBe('week') // Sunday closes the week
    expect(M.sectionOf('2026-12-07', tue)).toBe('next')
    expect(M.sectionOf('2026-12-13', tue)).toBe('next')
    expect(M.sectionOf('2026-12-14', tue)).toBe(null)
    expect(M.sectionOf(null, tue)).toBe(null)
  })
  it('has no "this week" left on a Sunday', () => {
    const sun = at('2026-12-06')
    expect(M.sectionOf('2026-12-07', sun)).toBe('tom')
    expect(M.sectionOf('2026-12-08', sun)).toBe('next')
  })
  it('finds the dates to push to', () => {
    expect(M.pushDates(tue)).toEqual({ today: '2026-12-01', tom: '2026-12-02', weekend: '2026-12-05', next: '2026-12-07' })
    // On a Saturday the weekend is the NEXT one, and on a Monday next week is 7 days out.
    expect(M.pushDates(at('2026-12-05')).weekend).toBe('2026-12-12')
    expect(M.pushDates(at('2026-12-07')).next).toBe('2026-12-14')
  })
})

describe('guesses', () => {
  it('labels the kind of work', () => {
    expect(M.guessKind('Laundry')).toBe('phys')
    expect(M.guessKind('New app logo')).toBe('claude')
    expect(M.guessKind('Gift for a friend')).toBe(null)
  })
  it('calls a reminder work when it shares a word with an Arrow project', () => {
    const words = new Set(M.significantWords('Global Rollout Tracker'))
    expect(M.guessDom('Action items - Rollout tracker', words)).toBe('work')
    expect(M.guessDom('Gift for a friend', words)).toBe('life')
    expect(M.guessDom('Arrow -', new Set())).toBe('work')
  })
  it('offers the Course+ project a reminder points at', () => {
    const projects = [{ id: 1, name: 'Global Rollout Tracker' }, { id: 2, name: 'Partner Program' }, { id: 3, name: 'Desk Setup' }]
    expect(M.relatedProjects('Action items - Rollout tracker', projects).map((p) => p.id)).toEqual([1])
    expect(M.relatedProjects('Action items - Partner sync', projects).map((p) => p.id)).toEqual([2])
    expect(M.relatedProjects('Gift for a friend', projects)).toEqual([])
  })
  it('names a group from what is in it', () => {
    expect(M.groupName([{ proj: 'Partner Program', pillar: 'arrow' }, { proj: 'Partner Program', pillar: 'arrow' }])).toBe('Partner Program')
    expect(M.groupName([{ kind: 'phys' }, { kind: 'phys' }])).toBe('Chores')
    expect(M.groupName([{ pillar: 'arrow' }, { pillar: 'arrow', proj: 'X' }])).toBe('Arrow')
    expect(M.groupName([{ pillar: 'arrow' }, { pillar: 'life' }])).toBe('New group')
  })
  it('writes a prompt that carries the context a short title lacks', () => {
    const text = M.buildPrompt({
      task: { title: 'New app logo', src: 'rem', due: '2026-12-01' },
      start: 'Have Claude generate a few logo ideas.',
      group: 'Claude work',
      siblings: ['Set up watch dev mode'],
    })
    expect(text).toContain('"New app logo"')
    expect(text).toContain('Apple Reminders, due 2026-12-01')
    expect(text).toContain('"Claude work" with: Set up watch dev mode')
    expect(text).toContain('First step I have in mind: Have Claude generate a few logo ideas.')
  })
})

describe('layout', () => {
  const D = '2026-12-01'
  const pos = { x: 40, y: 50 }
  const items = (l) => M.dayNodes(l, D).map((n) => n.items)

  it('places a task, then stacks a second one onto it as a group', () => {
    const l = M.placeNode(M.emptyLayout(), D, ['r:1'], pos)
    expect(M.dayNodes(l, D)[0]).toMatchObject({ group: false, name: null, items: ['r:1'] })
    const res = M.absorb(l, D, M.dayNodes(l, D)[0].id, ['c:2'], 'Arrow')
    expect(res.becameGroup).toBe(true)
    expect(M.dayNodes(res.layout, D)[0]).toMatchObject({ group: true, name: 'Arrow', items: ['r:1', 'c:2'] })
  })
  it('keeps a task in one place only', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2'], pos, { name: 'A' })
    l = M.placeNode(l, D, ['r:3'], { x: 400, y: 50 })
    const target = M.dayNodes(l, D)[1].id
    l = M.absorb(l, D, target, ['r:2'], 'B').layout
    // r:2 left the first group, which fell back to a single task.
    expect(items(l)).toEqual([['r:1'], ['r:3', 'r:2']])
    expect(M.dayNodes(l, D)[0].group).toBe(false)
  })
  it('takes a task out of a group and ungroups', () => {
    const l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2', 'r:3'], pos, { name: 'A' })
    const id = M.dayNodes(l, D)[0].id
    const out = M.takeOut(l, D, id, 'r:2', 900)
    expect(items(out)).toEqual([['r:1', 'r:3'], ['r:2']])
    expect(items(M.ungroup(l, D, id, 900))).toEqual([['r:1'], ['r:2'], ['r:3']])
  })
  it('reorders a list by dropping before or after another entry', () => {
    const l = ['a', 'b', 'c', 'd']
    expect(M.moveInList(l, 'd', 'a')).toEqual(['d', 'a', 'b', 'c'])
    expect(M.moveInList(l, 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(M.moveInList(l, 'a', 'c')).toEqual(['b', 'a', 'c', 'd'])
    expect(M.moveInList(l, 'b', null)).toEqual(['a', 'c', 'd', 'b'])
    expect(M.moveInList(l, 'b', 'b')).toBe(l)
    expect(M.moveInList(l, 'zz', 'a')).toBe(l)
  })
  it('reorders the tasks inside one group and leaves other groups alone', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2', 'r:3'], pos, { name: 'A' })
    l = M.placeNode(l, D, ['r:8', 'r:9'], { x: 400, y: 50 }, { name: 'B' })
    const id = M.dayNodes(l, D)[0].id
    expect(items(M.reorderInNode(l, D, id, 'r:3', 'r:1', false))).toEqual([['r:3', 'r:1', 'r:2'], ['r:8', 'r:9']])
  })
  it('moves a task into another group at the spot it was dropped', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2', 'r:3'], pos, { name: 'A' })
    l = M.placeNode(l, D, ['r:8', 'r:9'], { x: 400, y: 50 }, { name: 'B' })
    l = M.placeNode(l, D, ['r:5'], { x: 400, y: 300 })
    const [a, b, c] = M.dayNodes(l, D).map((n) => n.id)
    l = M.makeArea(l, D, [a, b, c], 'Arrow')
    // Before a row, after a row, and onto the section (no row) for the end.
    expect(items(M.moveKeyToNode(l, D, 'r:3', b, 'r:9', false).layout)).toEqual([['r:1', 'r:2'], ['r:8', 'r:3', 'r:9'], ['r:5']])
    expect(items(M.moveKeyToNode(l, D, 'r:3', b, 'r:8', true).layout)).toEqual([['r:1', 'r:2'], ['r:8', 'r:3', 'r:9'], ['r:5']])
    expect(items(M.moveKeyToNode(l, D, 'r:3', b, null, false).layout)).toEqual([['r:1', 'r:2'], ['r:8', 'r:9', 'r:3'], ['r:5']])
    // Same group: it is just a reorder.
    expect(items(M.moveKeyToNode(l, D, 'r:3', a, 'r:1', false).layout)).toEqual([['r:3', 'r:1', 'r:2'], ['r:8', 'r:9'], ['r:5']])
    // Onto a single task: the pair becomes a named group.
    const paired = M.moveKeyToNode(l, D, 'r:9', c, 'r:5', false, 'Pair')
    expect(paired.becameGroup).toBe(true)
    expect(M.dayNodes(paired.layout, D).find((n) => n.id === c)).toMatchObject({ group: true, name: 'Pair', items: ['r:9', 'r:5'] })
    // The group it left is down to one task, so it is a single task again.
    expect(M.dayNodes(paired.layout, D).find((n) => n.id === b)).toMatchObject({ group: false, name: null, items: ['r:8'] })
    // A single task that moves away takes its node out of the area with it.
    const gone = M.moveKeyToNode(l, D, 'r:5', a, null, false).layout
    expect(M.dayAreas(gone, D)[0].nodes).toEqual([a, b])
    expect(M.moveKeyToNode(l, D, 'r:1', 'nope', null, false).layout).toBe(l)
  })
  it('reorders the groups inside an area without moving them', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2'], pos, { name: 'A' })
    l = M.placeNode(l, D, ['r:3', 'r:4'], { x: 400, y: 50 }, { name: 'B' })
    l = M.placeNode(l, D, ['r:5'], { x: 400, y: 300 })
    const [a, b, c] = M.dayNodes(l, D).map((n) => n.id)
    l = M.makeArea(l, D, [a, b, c], 'Arrow')
    const area = M.dayAreas(l, D)[0].id
    const next = M.reorderInArea(l, D, area, c, a, false)
    expect(M.dayAreas(next, D)[0].nodes).toEqual([c, a, b])
    expect(M.dayAreas(M.reorderInArea(l, D, area, a, b, true), D)[0].nodes).toEqual([b, a, c])
    expect(M.dayNodes(next, D)).toEqual(M.dayNodes(l, D))
  })
  it('groups nodes into a named area, one area per node', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2'], pos, { name: 'A' })
    l = M.placeNode(l, D, ['r:3', 'r:4'], { x: 400, y: 50 }, { name: 'B' })
    l = M.placeNode(l, D, ['r:5'], { x: 400, y: 300 })
    const [a, b, c] = M.dayNodes(l, D).map((n) => n.id)
    l = M.makeArea(l, D, [a, b], ' Arrow ')
    expect(M.dayAreas(l, D)).toMatchObject([{ name: 'Arrow', nodes: [a, b] }])
    // b moves to a second area and leaves the first.
    l = M.makeArea(l, D, [b, c], '')
    expect(M.dayAreas(l, D).map((x) => [x.name, x.nodes])).toEqual([['Arrow', [a]], ['New area', [b, c]]])
    expect(M.makeArea(l, D, ['nope'], 'X')).toBe(l)
  })
  it('keeps an area in step with its nodes', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2'], pos, { name: 'A' })
    l = M.placeNode(l, D, ['r:3'], { x: 400, y: 50 })
    const [a, b] = M.dayNodes(l, D).map((n) => n.id)
    l = M.makeArea(l, D, [a, b], 'Arrow')
    const area = M.dayAreas(l, D)[0].id
    // Moving the area moves every group in it by the same amount.
    const moved = M.shiftArea(l, D, area, 20, 30, 2000)
    expect(M.dayNodes(moved, D).map((n) => [n.x, n.y])).toEqual([[60, 80], [420, 80]])
    // A node that disappears leaves the area; the last one takes the area with it.
    l = M.removeKeys(l, D, ['r:3'])
    expect(M.dayAreas(l, D)[0].nodes).toEqual([a])
    expect(M.dayAreas(M.removeKeys(l, D, ['r:1', 'r:2']), D)).toEqual([])
    // Dissolving an area leaves its groups where they are.
    expect(items(M.removeArea(l, D, area))).toEqual([['r:1', 'r:2']])
    // Pruning and placeholder swaps carry areas along.
    expect(M.dayAreas(M.pruneLayout(l, new Set(['r:1', 'r:2']), [D]), D)).toHaveLength(1)
    const pend = { ...l, pending: [{ key: 'p:z', title: 'Zed', due: D, at: 1 }] }
    expect(M.dayAreas(M.reconcilePending(pend, [{ id: 'q', title: 'Zed', dueDate: D }]), D)).toHaveLength(1)
  })
  it('splits a block checklist into sections in first-seen order', () => {
    const items = [{ id: 1, g: 'Rollout' }, { id: 2, g: 'Launch' }, { id: 3, g: null }, { id: 4, g: 'Rollout' }]
    const out = M.blockSections(items, (it) => it.g)
    expect(out.map((x) => [x.name, x.items.map((i) => i.id)])).toEqual([['Rollout', [1, 4]], ['Launch', [2]], ['', [3]]])
    expect(M.blockSections([], () => 'x')).toEqual([])
  })
  it('keeps days separate', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1'], pos)
    l = M.placeNode(l, '2026-12-02', ['r:2'], pos)
    expect(items(l)).toEqual([['r:1']])
    expect(M.dayNodes(l, '2026-12-02').map((n) => n.items)).toEqual([['r:2']])
  })
  it('finds a free spot that does not sit on another node', () => {
    const l = M.placeNode(M.emptyLayout(), D, ['r:1'], { x: 30, y: 46 })
    const spot = M.freeSpot(M.dayNodes(l, D), 900)
    expect(spot).not.toEqual({ x: 30, y: 46 })
    expect(Math.abs(spot.x - 30) >= M.NODE_W + 14 || Math.abs(spot.y - 46) >= M.NODE_H).toBe(true)
  })
  it('prunes tasks that are gone and days that are over', () => {
    let l = M.placeNode(M.emptyLayout(), D, ['r:1', 'r:2'], pos, { name: 'A' })
    l = M.placeNode(l, '2026-11-30', ['r:9'], pos)
    l = { ...l, kinds: { 'r:1': 'deep', 'r:2': 'phys' }, links: { itemA: 'r:1', itemB: 'r:2' } }
    const pruned = M.pruneLayout(l, new Set(['r:1']), [D, '2026-12-02'])
    expect(Object.keys(pruned.days)).toEqual([D])
    expect(M.dayNodes(pruned, D)[0]).toMatchObject({ items: ['r:1'], group: false })
    expect(pruned.kinds).toEqual({ 'r:1': 'deep' })
    expect(pruned.links).toEqual({ itemA: 'r:1' })
  })
  it('swaps a placeholder for the real reminder once Apple has made it', () => {
    let l = { ...M.emptyLayout(), pending: [{ key: 'p:a', title: 'Call the dentist', due: D, at: 1 }], kinds: { 'p:a': 'deep' }, links: { item1: 'p:a' } }
    l = M.placeNode(l, D, ['p:a'], pos)
    const none = M.reconcilePending(l, [{ id: 'x', title: 'Something else', dueDate: D }])
    expect(none).toBe(l)
    const done = M.reconcilePending(l, [{ id: 'x', title: 'Call the dentist ', dueDate: D }])
    expect(done.pending).toEqual([])
    expect(items(done)).toEqual([['r:x']])
    expect(done.kinds).toEqual({ 'r:x': 'deep' })
    expect(done.links).toEqual({ item1: 'r:x' })
  })
  it('swaps to the key the reminder row carries (Apple id), not its row id', () => {
    const l = M.placeNode({ ...M.emptyLayout(), pending: [{ key: 'p:a', title: 'Chairs', due: D, at: 1 }] }, D, ['p:a'], pos)
    const done = M.reconcilePending(l, [{ id: 'row-uuid', key: 'r:apple-1', title: 'Chairs', dueDate: D }])
    expect(items(done)).toEqual([['r:apple-1']])
  })
  it('matches two placeholders with the same title to two different reminders', () => {
    const l = { ...M.emptyLayout(), pending: [{ key: 'p:a', title: 'Chairs', due: D, at: 1 }, { key: 'p:b', title: 'Chairs', due: D, at: 2 }] }
    const done = M.reconcilePending(M.placeNode(l, D, ['p:a', 'p:b'], pos), [{ id: 'x', title: 'Chairs', dueDate: D }, { id: 'y', title: 'Chairs', dueDate: D }])
    expect(items(done)).toEqual([['r:x', 'r:y']])
  })
  it('gives up on a placeholder the Mac never created', () => {
    const l = { ...M.emptyLayout(), pending: [{ key: 'p:old', title: 'A', due: D, at: 0 }, { key: 'p:new', title: 'B', due: D, at: 1000 * 3600 * 40 }] }
    expect(M.dropStalePending(l, 1000 * 3600 * 41).pending.map((p) => p.key)).toEqual(['p:new'])
  })
  it('survives a broken or missing saved layout', () => {
    expect(M.loadLayout({ getItem: () => '{not json' })).toEqual(M.emptyLayout())
    expect(M.loadLayout({ getItem: () => null })).toEqual(M.emptyLayout())
    expect(M.loadLayout(undefined)).toEqual(M.emptyLayout())
  })
})
