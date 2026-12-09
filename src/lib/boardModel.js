// Pure logic for the Board (the laptop planning screen). No React, no Supabase,
// so every rule here can be unit tested.
//
// The Board has three kinds of state and they must stay separate:
//   1. Tasks      — owned by Apple Reminders (today_reminders) and Course+
//                   (cp_tasks). The Board only reads them and sends the same
//                   writes the phone app already sends.
//   2. Blocks     — placed_blocks + block_items, owned by Today.
//   3. Layout     — where a task sits in the open space, which tasks are
//                   stacked into a group, and the group's name. This is NEW,
//                   view-only state and lives in localStorage on the laptop.
//                   It is never written into a reminder or a Course+ task, so a
//                   sync can never clobber it and it can never corrupt a task.
//
// Task keys: 'r:<today_reminders.id>', 'c:<cp_tasks.id>', and 'p:<uuid>' for a
// reminder typed on the Board that Apple has not created yet.

import { isoDate, addDays } from './day.js'
import { daysFromToday } from './surfaceActions.js'

export const DAY_START = 7 * 60
export const DAY_END = 22 * 60
export const HOUR_PX = 44
export const SNAP = 15
export const MIN_BLOCK = 15
export const NODE_W = 246
export const NODE_H = 150

export const KINDS = ['claude', 'deep', 'phys']
export const KIND_LABEL = { claude: 'Claude work', deep: 'Deep work', phys: 'Physical' }

// ─────────── time ───────────

export function fmtTime(min) {
  const h24 = Math.floor(min / 60)
  const m = Math.round(min % 60)
  const ap = h24 >= 12 ? 'PM' : 'AM'
  const h = h24 % 12 || 12
  return `${h}:${String(m).padStart(2, '0')} ${ap}`
}

export function fmtHour(min) {
  return fmtTime(min).replace(':00', '')
}

export function yOf(min) {
  return Math.round(((min - DAY_START) / 60) * HOUR_PX)
}

export function snap(min) {
  return Math.round(min / SNAP) * SNAP
}

// Keep a block of `dur` minutes fully inside the visible day.
export function clampStart(min, dur) {
  return Math.max(DAY_START, Math.min(snap(min), DAY_END - dur))
}

// A pointer y (px from the top of the grid) to a snapped start time.
export function startFromY(y, dur) {
  return clampStart(DAY_START + (y / HOUR_PX) * 60, dur)
}

// Pulling the bottom edge: the start stays, the end moves.
export function resizeBottom(start, dur, deltaMin) {
  const next = Math.max(MIN_BLOCK, Math.min(snap(dur + deltaMin), DAY_END - start))
  return { start, dur: next }
}

// Pulling the top edge: the end stays, the start moves.
export function resizeTop(start, dur, deltaMin) {
  const end = start + dur
  const nextStart = Math.max(DAY_START, Math.min(snap(start + deltaMin), end - MIN_BLOCK))
  return { start: nextStart, dur: end - nextStart }
}

// One task gets half an hour. A group gets half an hour per task, between 45
// minutes and two hours. A starting guess; he stretches it on the calendar.
export function defaultDuration(count, isGroup) {
  if (!isGroup) return 30
  return Math.min(120, Math.max(45, 30 * count))
}

export const hourToMin = (hour) => Math.round(Number(hour) * 60)
export const minToHour = (min) => min / 60

// Meetings that overlap an earlier one get nudged right so both titles show.
export function markOverlaps(meetings) {
  return meetings.map((m, i) => ({
    ...m,
    lap: meetings.some((o, j) => j < i && o.start < m.start + m.dur && m.start < o.start + o.dur),
  }))
}

// Lay overlapping meetings side by side instead of on top of each other, so
// every one keeps a visible, clickable title. Each meeting gets `col` (which
// column) and `cols` (how many columns its cluster of overlaps needs).
export function meetingColumns(meetings) {
  const sorted = [...meetings].sort((a, b) => a.start - b.start || b.dur - a.dur)
  const out = []
  let cluster = []
  let clusterEnd = -Infinity
  const flush = () => {
    const cols = cluster.reduce((m, x) => Math.max(m, x.col + 1), 0)
    for (const x of cluster) out.push({ ...x, cols })
    cluster = []
  }
  for (const m of sorted) {
    if (m.start >= clusterEnd) flush()
    const taken = new Set(cluster.filter((x) => x.start + x.dur > m.start).map((x) => x.col))
    let col = 0
    while (taken.has(col)) col++
    cluster.push({ ...m, col })
    clusterEnd = Math.max(clusterEnd, m.start + m.dur)
  }
  flush()
  return out
}

// ─────────── days ───────────

// Which Reminders filter a due date belongs to, relative to the real today.
// Overdue folds into 'today', the way Apple's own Today list does. 'week' runs
// through this Sunday, 'next' through the Sunday after. Later than that, or no
// date at all, is not part of planning and returns null.
export function sectionOf(dueISO, now = new Date()) {
  const d = daysFromToday(dueISO, now)
  if (d == null) return null
  if (d <= 0) return 'today'
  if (d === 1) return 'tom'
  const toSunday = (7 - now.getDay()) % 7
  if (d <= toSunday) return 'week'
  if (d <= toSunday + 7) return 'next'
  return null
}

// The Sunday that ends the week holding `todayISO`, as YYYY-MM-DD (local).
export function endOfWeekISO(todayISO) {
  const d = new Date(todayISO + 'T00:00:00')
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7))
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// The dates a task can be pushed to.
export function pushDates(now = new Date()) {
  const dow = now.getDay()
  const toSat = (6 - dow + 7) % 7 || 7
  const toMon = (1 - dow + 7) % 7 || 7
  return {
    today: isoDate(now),
    tom: isoDate(addDays(1, now)),
    weekend: isoDate(addDays(toSat, now)),
    next: isoDate(addDays(toMon, now)),
  }
}

export function longDate(iso) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

export function shortDate(iso) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

// ─────────── guesses (always overridable by a click) ───────────

const PHYS = /\b(laundry|clean|return|pick up|buy|trash|covers?|shelf|backyard|pack|groceries|dishes|vacuum|mail|drop off)\b/i
const CLAUDE = /\b(app|skill|claude|suite|logo|feature|script|automation|mock|draft|prompt|bug|fix)\b/i

export function guessKind(title) {
  if (PHYS.test(title || '')) return 'phys'
  if (CLAUDE.test(title || '')) return 'claude'
  return null
}

const GENERIC = new Set(['project', 'program', 'tracker', 'setup', 'with', 'from', 'that', 'this', 'your', 'plan', 'list', 'items', 'action', 'meeting', 'weekly', 'update'])

export function significantWords(text) {
  return (text || '')
    .toLowerCase()
    .split(/[^a-z0-9+]+/)
    .filter((w) => w.length >= 3 && !GENERIC.has(w))
}

// Is this reminder work? Reminders carry no domain, so this is a guess from
// the words in his Arrow project names plus a few standing ones.
export function guessDom(title, workWords) {
  const words = new Set(significantWords(title))
  if (/\b(arrow|standup|1:1|sprint|meeting|action items)\b/i.test(title || '')) return 'work'
  for (const w of workWords ?? []) if (words.has(w)) return 'work'
  return 'life'
}

// Course+ projects a reminder might be a pointer to ("Action items - Rollout
// tracker" -> "Global Rollout Tracker"). Generic words are allowed here,
// unlike in guessDom, because the result is only ever an offer he can ignore.
export function relatedProjects(title, projects, limit = 2) {
  const words = new Set((title || '').toLowerCase().split(/[^a-z0-9+]+/).filter((w) => w.length >= 4))
  return projects
    .map((p) => ({
      p,
      hits: p.name.toLowerCase().split(/[^a-z0-9+]+/).filter((w) => w.length >= 4 && words.has(w)).length,
    }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit)
    .map((x) => x.p)
}

export function groupName(tasks) {
  if (!tasks.length) return 'New group'
  const proj = tasks[0].proj
  if (proj && tasks.every((t) => t.proj === proj)) return proj
  if (tasks.every((t) => t.kind === 'phys')) return 'Chores'
  if (tasks.every((t) => t.kind === 'claude')) return 'Claude work'
  if (tasks.every((t) => t.pillar === 'arrow')) return 'Arrow'
  return 'New group'
}

// The pillar a new block should take: Arrow only when everything in it is.
export function blockPillar(tasks) {
  return tasks.length && tasks.every((t) => t.pillar === 'arrow') ? 'arrow' : 'life'
}

// ─────────── starting actions ───────────

export function defaultStart(title) {
  return `Have Claude take a first pass at "${title}" and come back with options.`
}

// The text "Copy prompt" puts on the clipboard. His reminders are one to three
// words, so the prompt carries the context a bare title lacks: where the task
// lives, what sits next to it, and the first step he has in mind.
export function buildPrompt({ task, start, group, siblings = [], projectTasks = [] }) {
  const lines = [`I want to get started on this task: "${task.title}"`]
  if (task.src === 'cp') lines.push(`It is a Course+ task in the project "${task.proj}".`)
  else lines.push(`It is one of my Apple Reminders${task.due ? `, due ${task.due}` : ''}.`)
  if (projectTasks.length) lines.push(`Other open tasks in that project: ${projectTasks.join('; ')}.`)
  if (group && siblings.length) lines.push(`I grouped it under "${group}" with: ${siblings.join('; ')}.`)
  lines.push('', `First step I have in mind: ${start || defaultStart(task.title)}`, '')
  lines.push('Do the smallest useful first step now. If the task is too vague to act on, ask me up to three questions first.')
  return lines.join('\n')
}

// ─────────── layout ───────────

export const LAYOUT_KEY = 'today.board.v1'

export function emptyLayout() {
  return { v: 1, days: {}, kinds: {}, starts: {}, doms: {}, links: {}, pending: [] }
}

export function loadLayout(storage) {
  try {
    const raw = storage?.getItem(LAYOUT_KEY)
    if (!raw) return emptyLayout()
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.v !== 1) return emptyLayout()
    return { ...emptyLayout(), ...parsed }
  } catch {
    return emptyLayout()
  }
}

export function saveLayout(storage, layout) {
  try {
    storage?.setItem(LAYOUT_KEY, JSON.stringify(layout))
  } catch {
    // Private window or a full disk: the board still works for this session.
  }
}

export function dayNodes(layout, date) {
  return layout.days[date]?.nodes ?? []
}

// An area is a named set of nodes ("Arrow" holding three project groups). It
// owns no tasks itself, only node ids, so it can never disagree with the nodes
// about where a task is. An area whose nodes are all gone is gone too.
export function dayAreas(layout, date) {
  return layout.days[date]?.areas ?? []
}

function cleanAreas(areas, nodes) {
  const ids = new Set(nodes.map((n) => n.id))
  return areas.map((a) => ({ ...a, nodes: a.nodes.filter((id) => ids.has(id)) })).filter((a) => a.nodes.length)
}

function withNodes(layout, date, nodes) {
  const clean = normalize(nodes)
  return { ...layout, days: { ...layout.days, [date]: { nodes: clean, areas: cleanAreas(dayAreas(layout, date), clean) } } }
}

function withAreas(layout, date, areas) {
  const nodes = dayNodes(layout, date)
  return { ...layout, days: { ...layout.days, [date]: { nodes, areas: cleanAreas(areas, nodes) } } }
}

// Put these nodes into one named area. A node is in at most one area, so it
// leaves whichever it was in.
export function makeArea(layout, date, nodeIds, name) {
  const have = new Set(dayNodes(layout, date).map((n) => n.id))
  const ids = [...new Set(nodeIds)].filter((id) => have.has(id))
  if (!ids.length) return layout
  const others = dayAreas(layout, date).map((a) => ({ ...a, nodes: a.nodes.filter((id) => !ids.includes(id)) }))
  return withAreas(layout, date, [...others, { id: newId(), name: (name || '').trim() || 'New area', nodes: ids }])
}

export function renameArea(layout, date, areaId, name) {
  return withAreas(layout, date, dayAreas(layout, date).map((a) => (a.id === areaId ? { ...a, name: name.trim() || 'Area' } : a)))
}

// Dissolve the area. Its groups stay exactly where they are.
export function removeArea(layout, date, areaId) {
  return withAreas(layout, date, dayAreas(layout, date).filter((a) => a.id !== areaId))
}

export function dropFromArea(layout, date, areaId, nodeId) {
  return withAreas(
    layout,
    date,
    dayAreas(layout, date).map((a) => (a.id === areaId ? { ...a, nodes: a.nodes.filter((id) => id !== nodeId) } : a))
  )
}

// Move an area: every group in it shifts by the same amount.
export function shiftArea(layout, date, areaId, dx, dy, width) {
  const area = dayAreas(layout, date).find((a) => a.id === areaId)
  if (!area) return layout
  return withNodes(
    layout,
    date,
    dayNodes(layout, date).map((n) => (area.nodes.includes(n.id) ? { ...n, ...clampPos(n.x + dx, n.y + dy, width) } : n))
  )
}

// A group with one task left is just a task; an empty node is nothing.
function normalize(nodes) {
  return nodes
    .filter((n) => n.items.length > 0)
    .map((n) => (n.items.length === 1 && n.group ? { ...n, group: false, name: null } : n))
}

export function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// First gap in the open space that does not sit on top of another node.
export function freeSpot(nodes, width) {
  const maxX = Math.max(width - NODE_W - 20, 60)
  for (let y = 46; y < 4000; y += 40) {
    for (let x = 30; x <= maxX; x += 40) {
      const hit = nodes.some((n) => Math.abs(n.x - x) < NODE_W + 14 && Math.abs(n.y - y) < NODE_H)
      if (!hit) return { x, y }
    }
  }
  return { x: 30, y: 46 }
}

export function clampPos(x, y, width) {
  const maxX = Math.max(width - 232, 0)
  return { x: Math.round(Math.max(6, Math.min(x, maxX))), y: Math.round(Math.max(30, y)) }
}

// Take these task keys out of every node on this day.
export function removeKeys(layout, date, keys) {
  const drop = new Set(keys)
  return withNodes(layout, date, dayNodes(layout, date).map((n) => ({ ...n, items: n.items.filter((k) => !drop.has(k)) })))
}

// Put tasks into the open space as one node. A task can only be in one place,
// so it is first taken out of anywhere else on that day.
export function placeNode(layout, date, keys, pos, { group = false, name = null } = {}) {
  const uniq = [...new Set(keys)]
  if (!uniq.length) return layout
  const cleared = removeKeys(layout, date, uniq)
  const isGroup = group || uniq.length > 1
  const node = { id: newId(), x: pos.x, y: pos.y, group: isGroup, name: isGroup ? name || 'New group' : null, items: uniq }
  return withNodes(cleared, date, [...dayNodes(cleared, date), node])
}

// Drop tasks onto an existing node. Returns the layout and whether the target
// just became a group (so the UI can offer to name it).
export function absorb(layout, date, targetId, keys, nameIfNew) {
  const uniq = [...new Set(keys)]
  const cleared = removeKeys(layout, date, uniq)
  let becameGroup = false
  const nodes = dayNodes(cleared, date).map((n) => {
    if (n.id !== targetId) return n
    const items = [...n.items, ...uniq.filter((k) => !n.items.includes(k))]
    if (!n.group && items.length > 1) {
      becameGroup = true
      return { ...n, items, group: true, name: nameIfNew || 'New group' }
    }
    return { ...n, items }
  })
  return { layout: withNodes(cleared, date, nodes), becameGroup }
}

// Move `id` within an ordered list so it lands just before `targetId`, or just
// after it when `after` is set. No target means the end of the list.
export function moveInList(list, id, targetId, after = false) {
  if (!list.includes(id) || id === targetId) return list
  const rest = list.filter((x) => x !== id)
  const at = targetId != null && rest.includes(targetId) ? rest.indexOf(targetId) + (after ? 1 : 0) : rest.length
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}

// Reorder the tasks inside one group.
export function reorderInNode(layout, date, nodeId, key, targetKey, after) {
  return withNodes(
    layout,
    date,
    dayNodes(layout, date).map((n) => (n.id === nodeId ? { ...n, items: moveInList(n.items, key, targetKey, after) } : n))
  )
}

// Move one task into another node, landing just before `targetKey` (or just
// after it when `after` is set; no target means the end). The node it leaves
// shrinks, and disappears if that was its last task. Dropping onto a single
// task makes the pair a group, as stacking on the open space does.
export function moveKeyToNode(layout, date, key, targetNodeId, targetKey, after, nameIfNew) {
  const nodes = dayNodes(layout, date)
  const target = nodes.find((n) => n.id === targetNodeId)
  if (!target) return { layout, becameGroup: false }
  if (target.items.includes(key)) return { layout: reorderInNode(layout, date, targetNodeId, key, targetKey, after), becameGroup: false }
  let becameGroup = false
  const next = nodes.map((n) => {
    if (n.id !== targetNodeId) return n.items.includes(key) ? { ...n, items: n.items.filter((k) => k !== key) } : n
    const items = moveInList([...n.items, key], key, targetKey, after)
    if (n.group) return { ...n, items }
    becameGroup = true
    return { ...n, items, group: true, name: nameIfNew || 'New group' }
  })
  return { layout: withNodes(layout, date, next), becameGroup }
}

// Reorder the groups inside one area. This is the order its inside view lists
// them in; where they sit on the open space does not change.
export function reorderInArea(layout, date, areaId, nodeId, targetNodeId, after) {
  return withAreas(
    layout,
    date,
    dayAreas(layout, date).map((a) => (a.id === areaId ? { ...a, nodes: moveInList(a.nodes, nodeId, targetNodeId, after) } : a))
  )
}

// Split a block's checklist into sections, in the order each section first
// appears. `sectionOf(item)` names the section (a group's name) or returns null
// for items that belong to none; those collect under one unnamed section.
export function blockSections(items, sectionOf) {
  const order = []
  const map = new Map()
  for (const it of items) {
    const name = sectionOf(it) || ''
    if (!map.has(name)) {
      map.set(name, [])
      order.push(name)
    }
    map.get(name).push(it)
  }
  return order.map((name) => ({ name, items: map.get(name) }))
}

export function moveNode(layout, date, id, pos) {
  return withNodes(layout, date, dayNodes(layout, date).map((n) => (n.id === id ? { ...n, x: pos.x, y: pos.y } : n)))
}

export function renameNode(layout, date, id, name) {
  return withNodes(layout, date, dayNodes(layout, date).map((n) => (n.id === id ? { ...n, name: name.trim() || 'Group' } : n)))
}

export function removeNode(layout, date, id) {
  return withNodes(layout, date, dayNodes(layout, date).filter((n) => n.id !== id))
}

// Pull one task out of a group into its own node beside it.
export function takeOut(layout, date, nodeId, key, width) {
  const src = dayNodes(layout, date).find((n) => n.id === nodeId)
  if (!src) return layout
  const pos = clampPos(src.x + 270, src.y + 20, width)
  return placeNode(layout, date, [key], pos)
}

export function ungroup(layout, date, nodeId, width) {
  const src = dayNodes(layout, date).find((n) => n.id === nodeId)
  if (!src) return layout
  let next = layout
  src.items.slice(1).forEach((key, i) => {
    next = placeNode(next, date, [key], clampPos(src.x + 30 * (i + 1), src.y + 120 + 76 * i, width))
  })
  return next
}

// Forget layout for tasks that no longer exist (completed on the phone,
// deleted in Course+) and for days that are over. `keepDates` are the dates
// still being planned. Only call this once the task data has LOADED: pruning
// against an empty, still-loading list would wipe the whole board.
export function pruneLayout(layout, validKeys, keepDates) {
  const days = {}
  for (const date of keepDates) {
    const nodes = normalize(dayNodes(layout, date).map((n) => ({ ...n, items: n.items.filter((k) => validKeys.has(k)) })))
    if (nodes.length) days[date] = { nodes, areas: cleanAreas(dayAreas(layout, date), nodes) }
  }
  const keep = (obj) => Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => validKeys.has(k)))
  // A link (block item -> reminder) is only worth keeping while its reminder exists.
  const links = Object.fromEntries(Object.entries(layout.links ?? {}).filter(([, key]) => validKeys.has(key)))
  return { ...layout, days, links, kinds: keep(layout.kinds), starts: keep(layout.starts), doms: keep(layout.doms) }
}

// A reminder typed on the Board exists only as a queued "create" until the Mac
// agent makes it in Apple and pushes it back (up to about five minutes). Until
// then it is shown from `pending`. When the real row arrives, swap the
// placeholder key for the real one everywhere so its place on the board holds.
export function reconcilePending(layout, reminders) {
  if (!layout.pending.length) return layout
  const used = new Set()
  const swaps = new Map()
  const still = []
  for (const p of layout.pending) {
    const match = reminders.find(
      (r) => !used.has(r.id) && (r.title || '').trim() === p.title.trim() && (!p.due || r.dueDate === p.due)
    )
    if (match) {
      used.add(match.id)
      swaps.set(p.key, match.key ?? `r:${match.id}`)
    } else still.push(p)
  }
  if (!swaps.size) return layout
  const swap = (k) => swaps.get(k) ?? k
  const rekey = (obj) => Object.fromEntries(Object.entries(obj ?? {}).map(([k, v]) => [swap(k), v]))
  const days = {}
  for (const [date, day] of Object.entries(layout.days)) {
    days[date] = { ...day, nodes: day.nodes.map((n) => ({ ...n, items: n.items.map(swap) })) }
  }
  const links = Object.fromEntries(Object.entries(layout.links ?? {}).map(([itemId, key]) => [itemId, swap(key)]))
  return { ...layout, days, links, pending: still, kinds: rekey(layout.kinds), starts: rekey(layout.starts), doms: rekey(layout.doms) }
}

// Give up on a placeholder the Mac never turned into a reminder (laptop was
// asleep for a day, the agent is down). Otherwise it would sit there forever.
export function dropStalePending(layout, now = Date.now(), maxAgeMs = 36 * 3600 * 1000) {
  const pending = layout.pending.filter((p) => now - (p.at ?? 0) < maxAgeMs)
  return pending.length === layout.pending.length ? layout : { ...layout, pending }
}
