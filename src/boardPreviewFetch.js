// Dev-only. Imported FIRST by boardPreview.jsx, before anything that creates
// the Supabase client, because supabase-js captures `fetch` when the client is
// built. Every request to the Supabase URL is answered from the in-memory
// tables below, so the real Board code (reads AND writes) can be exercised in a
// browser without a login and without touching a single real reminder, task or
// block. Nothing here is reachable from index.html.

import { isoDate, addDays } from './lib/day.js'

const today = isoDate()
const tomorrow = isoDate(addDays(1))
const day = (n) => isoDate(addDays(n))
let seq = 1
const uid = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`

const reminder = (title, due, extra = {}) => ({ id: uid(), source_id: `apple-${seq}`, title, notes: null, due_date: due, due_time: null, completed: false, ...extra })
const cpTask = (project_id, label, task_status = 'backlog', extra = {}) => ({
  id: uid(), project_id, label, done: false, next: false, waiting: null, work_type: null, task_status, due_date: null, sort: seq, priority: null, reschedule_count: 0, ...extra,
})
const block = (date, hour, duration_minutes, title, type, extra = {}) => ({
  id: uid(), date, hour, duration_minutes, title, type, pillar: type === 'meeting' ? null : type, project_id: null, source: type === 'meeting' ? 'ical' : 'today_user', source_id: null, items_view: 'list', ...extra,
})

const P = { partner: uid(), launch: uid(), rollout: uid(), desk: uid(), stock: uid() }
const arrowBlock = block(today, 9, 60, 'Arrow', 'arrow')

export const db = {
  today_reminders: [
    reminder('Action items - Partner sync', today),
    reminder('Action items - Rollout tracker', today),
    reminder('Meeting prep for tmrw', today),
    reminder('Course+ weekly cleanup', day(-2)),
    reminder('New app logo', today),
    reminder('Set up watch dev mode', today),
    reminder('Dinner party food - lock in orders; prep plan', today),
    reminder('Gift for a friend', today),
    reminder('Clean up outside', tomorrow),
    reminder('Cancel streaming trial', day(3)),
    reminder('AC Covers (if dry)', day(6)),
    reminder('Check bank balance', day(6)),
    reminder('No date, must stay hidden', null),
  ],
  today_reminder_actions: [],
  cp_areas: [{ id: 'arrow', name: 'Arrow' }, { id: 'life', name: 'Life' }, { id: 'side', name: 'Side Projects' }],
  cp_projects: [
    { id: P.partner, area_id: 'arrow', name: 'Partner Program', status: 'active', priority: null, sort: 1, due: null, blurb: null },
    { id: P.launch, area_id: 'arrow', name: 'Launch Plan', status: 'active', priority: null, sort: 2, due: null, blurb: null },
    { id: P.rollout, area_id: 'arrow', name: 'Global Rollout Tracker', status: 'active', priority: null, sort: 3, due: null, blurb: null },
    { id: P.desk, area_id: 'life', name: 'Desk Setup', status: 'active', priority: null, sort: 4, due: null, blurb: null },
    { id: P.stock, area_id: 'side', name: 'Stock', status: 'active', priority: null, sort: 5, due: null, blurb: null },
  ],
  cp_tasks: [
    cpTask(P.partner, 'Rollout plan', 'now'),
    cpTask(P.partner, 'Survey follow up', 'now'),
    cpTask(P.partner, 'Project plan w/ all components', 'backlog', { next: true }),
    cpTask(P.partner, 'Old icebox idea one'),
    cpTask(P.partner, 'Old icebox idea two'),
    cpTask(P.launch, 'Proposal for the spring offering', 'now'),
    cpTask(P.launch, 'Product fields on the intake form', 'now'),
    cpTask(P.rollout, 'Evaluate the new tool', 'now'),
    cpTask(P.rollout, 'Update spreadsheet and prep for tmrw', 'now'),
    cpTask(P.desk, 'Mount the monitor arm'),
    cpTask(P.stock, 'Shopping list not clearing after grocery push', 'backlog', { next: true }),
  ],
  placed_blocks: [
    arrowBlock,
    block(today, 10, 60, 'Weekly project call', 'meeting'),
    block(today, 10.5, 30, 'Sprint retrospective', 'meeting'),
    block(today, 11, 45, 'Arrow', 'arrow'),
    block(today, 12, 30, 'Life', 'life'),
    block(tomorrow, 9.5, 30, 'Daily standup', 'meeting'),
    block(tomorrow, 10, 30, 'Sprint planning', 'meeting'),
    block(tomorrow, 11, 60, 'Manager 1:1', 'meeting'),
    block(tomorrow, 11.5, 30, 'Story sync', 'meeting'),
    block(tomorrow, 13, 60, 'Bi-weekly check-in', 'meeting'),
  ],
  block_items: [
    { id: uid(), block_id: arrowBlock.id, date: today, position: 0, source: 'manual', cp_task_id: null, label: 'Prep for the tracker meeting', done: false, started_at: null, elapsed_seconds: 0 },
    { id: uid(), block_id: arrowBlock.id, date: today, position: 1, source: 'manual', cp_task_id: null, label: 'Review notes from the partner sync', done: false, started_at: null, elapsed_seconds: 0 },
  ],
}

// Every write the Board makes, newest last. Read it in the console
// (window.__boardWrites) to check what a gesture actually sent.
export const writes = []

function matcher(params) {
  const tests = []
  for (const [col, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(col)) continue
    const [op, ...rest] = raw.split('.')
    const val = rest.join('.')
    if (op === 'eq') tests.push((r) => String(r[col]) === val)
    else if (op === 'lte') tests.push((r) => r[col] != null && String(r[col]) <= val)
    else if (op === 'in') {
      const set = new Set(val.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')))
      tests.push((r) => set.has(String(r[col])))
    } else if (op === 'is') tests.push((r) => (val === 'null' ? r[col] == null : String(r[col]) === val))
    else if (op === 'not' && val === 'is.null') tests.push((r) => r[col] != null)
  }
  return (r) => tests.every((t) => t(r))
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const realFetch = window.fetch.bind(window)
const base = import.meta.env.VITE_SUPABASE_URL

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url)
  if (!base || !url.href.startsWith(base)) return realFetch(input, init)
  if (!url.pathname.startsWith('/rest/v1/')) return json({}, 404)
  const table = url.pathname.replace('/rest/v1/', '')
  const rows = db[table]
  if (!rows) return json({ message: `no fake table ${table}` }, 404)
  const method = (init.method || 'GET').toUpperCase()
  const headers = new Headers(init.headers)
  const one = (headers.get('Accept') || '').includes('vnd.pgrst.object')
  const want = (headers.get('Prefer') || '').includes('return=representation')
  const match = matcher(url.searchParams)
  const reply = (list) => (one ? json(list[0] ?? null) : json(list))

  if (method === 'GET') return reply(rows.filter(match))
  const body = init.body ? JSON.parse(init.body) : null
  writes.push({ method, table, query: url.search, body })
  if (method === 'POST') {
    const defaults = table === 'today_reminder_actions' ? { status: 'pending' } : table === 'block_items' ? { done: false } : {}
    const added = (Array.isArray(body) ? body : [body]).map((r) => ({ id: uid(), ...defaults, ...r }))
    rows.push(...added)
    return want ? reply(added) : json(null, 201)
  }
  if (method === 'PATCH') {
    const hit = rows.filter(match)
    hit.forEach((r) => Object.assign(r, body))
    return want ? reply(hit) : json(null, 204)
  }
  if (method === 'DELETE') {
    const gone = rows.filter(match)
    db[table] = rows.filter((r) => !match(r))
    if (table === 'placed_blocks') {
      const ids = new Set(gone.map((r) => r.id))
      db.block_items = db.block_items.filter((i) => !ids.has(i.block_id))
    }
    return want ? reply(gone) : json(null, 204)
  }
  return json({}, 405)
}

window.__boardDb = db
window.__boardWrites = writes
