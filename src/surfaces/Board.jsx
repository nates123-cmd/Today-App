// The Board: a laptop screen for laying out a day.
//
//   left    a menu of the two sources, Apple Reminders and Course+
//   middle  open space. Drag tasks in and leave them anywhere; drop one on
//           another to stack them into a group; click a stack to go inside.
//   right   the day's calendar. Meetings are read-only; drop a task or a stack
//           on it to block time, drag a block to move it, pull an edge to
//           stretch it.
//
// Reached at #board. The phone ritual (App.jsx) is untouched. What lives where
// is spelled out at the top of lib/boardModel.js: tasks and blocks are the
// same rows the phone uses, and only the open-space layout is new, local state.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MustsCard } from './MustsCard.jsx'
import { usePillars } from '../lib/usePillars.js'
import { useBoardReminders, useBoardDay, setCourseTaskDone, createCourseTask, deleteCourseTask } from '../lib/useBoardData.js'
import { todayISO, tomorrowISO, isoDate, addDays, isPlanningTomorrow } from '../lib/day.js'
import { daysFromToday } from '../lib/surfaceActions.js'
import * as M from '../lib/boardModel.js'
import { launcher } from '../lib/launcher.js'

const SECTIONS = [
  { id: 'today', label: 'Today' },
  { id: 'tom', label: 'Tomorrow' },
  { id: 'week', label: 'This week' },
  { id: 'next', label: 'Next week' },
]
const FOLD_KEY = 'today.board.fold'
const STATUS_RANK = { now: 0, next: 1, in_progress: 2, open: 3, icebox: 4, waiting: 5 }
const LENGTHS = [30, 45, 60, 90, 120]

// The side panel leads with what matters today: Course+ "In focus now" first,
// then anything due today or overdue, then Next, then the rest.
const cpDue = (t) => (t.doDate ? String(t.doDate).slice(0, 10) : t.cpDue ?? null)
const cpDueToday = (t, today) => { const d = cpDue(t); return !!d && d <= today }
const cpDueLabel = (d, today) => {
  if (d === today) return 'due today'
  const late = -daysFromToday(d, new Date(today + 'T00:00:00'))
  return late === 1 ? '1 day late' : `${late} days late`
}
// Now is decided against the Board's live date, not the date the tasks were
// fetched on: a Course+ 'deferred' task joins Now on its due date, and the
// Board is often left open overnight.
const isNowTask = (t, today) => (t.deferred ? cpDueToday(t, today) : t.status === 'now' || t.status === 'in_progress')
// The Open list under "In focus now" (Now tasks excluded). Like Course+'s own
// chips these overlap: a task due today also counts in This week, and a Next
// task with a date counts under its date too.
const CP_OPEN = [
  { id: 'today', label: 'Today', test: (t, today) => cpDueToday(t, today) },
  { id: 'week', label: 'This week', test: (t, today) => { const d = cpDue(t); return !!d && d <= M.endOfWeekISO(today) } },
  { id: 'next', label: 'Next', test: (t) => t.status === 'next' },
  { id: 'waiting', label: 'Waiting', test: (t) => t.status === 'waiting' },
]
const cpRank = (t, today) =>
  isNowTask(t, today) ? 0 : cpDueToday(t, today) ? 1 : t.status === 'next' ? 2 : 3

function loadFold() {
  try {
    return { rem: false, cp: false, cal: false, ...JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') }
  } catch {
    return { rem: false, cp: false, cal: false }
  }
}

function Dot({ pillar }) {
  return <span className={`bd-dot p-${pillar || 'life'}`} title={pillar === 'arrow' ? 'Work (Arrow)' : 'Life'} />
}

function Caret({ folded }) {
  return <span className="bd-car">{folded ? '▸' : '▾'}</span>
}

// A one-line "type and press Enter" row. Keeps focus so several can be added
// in a row.
function AddLine({ placeholder, onAdd, sub }) {
  const [value, setValue] = useState('')
  return (
    <form
      className={`bd-addrow${sub ? ' sub' : ''}`}
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        const v = value.trim()
        if (!v) return
        setValue('')
        onAdd(v)
      }}
    >
      <span className="bd-plusmark">+</span>
      <input type="text" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setValue(e.target.value)} />
    </form>
  )
}

// One task as it appears inside a group or a block.
// `drag`: [kind, id] makes the row draggable out of the inside view, onto a
// push zone, the open space or another group.
function ItemRow({ title, done, pillar, source, kind, start, canAct, onTick, onKind, onStart, onCopy, onTakeOut, drag, rowId, cursor, onPrompt, launched }) {
  return (
    <div className={`bd-item${done ? ' done' : ''}${cursor ? ' bd-cursor' : ''}`} data-row={rowId} {...(drag ? { 'data-drag': drag[0], 'data-id': drag[1] } : {})}>
      <button type="button" className="bd-check" aria-pressed={done} aria-label={`Done: ${title}`} onClick={onTick} />
      <div className="bd-ib">
        <div className="bd-itop">
          <Dot pillar={pillar} />
          <span className="bd-ittl">{title}</span>
          <span className="bd-src">{source}</span>
          {launched && <span className="bd-agent" title={`Session ${launched.id || ''} started ${new Date(launched.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}>agent</span>}
        </div>
        {!done && canAct && (
          <>
            {kind === 'claude' && (
              <div className="bd-start">
                <span className="bd-lbl">Start</span>
                <textarea rows={2} value={start} aria-label={`First step for ${title}`} onChange={(e) => onStart(e.target.value)} />
                <div className="bd-irow">
                  <button type="button" className="bd-btn" onClick={onPrompt}>Prompt and launch</button>
                  <button type="button" className="bd-btn" onClick={onCopy}>Copy prompt</button>
                </div>
              </div>
            )}
            <div className="bd-irow">
              <button type="button" className={`bd-mode ${kind || 'none'}`} title="Click to change the kind of work" onClick={onKind}>
                {M.KIND_LABEL[kind] || '+ kind'}
              </button>
              {onTakeOut && <button type="button" className="bd-textbtn" onClick={onTakeOut}>Take out</button>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default function Board() {
  // Re-read on a timer (below), not frozen at mount: the Board gets left open
  // overnight after planning tomorrow, and a frozen date would have the header,
  // the calendar and every due date it writes a day behind in the morning.
  const [today, setToday] = useState(() => todayISO())
  const [tomorrow, setTomorrow] = useState(() => tomorrowISO())
  const [dayKey, setDayKey] = useState(() => (isPlanningTomorrow() ? 'tom' : 'today'))
  const date = dayKey === 'today' ? today : tomorrow

  const rem = useBoardReminders()
  const course = usePillars()
  const dayToday = useBoardDay(today)
  const dayTom = useBoardDay(tomorrow)
  const day = dayKey === 'today' ? dayToday : dayTom

  const [layout, setLayout] = useState(() => M.dropStalePending(M.loadLayout(localStorage)))
  const [remFilter, setRemFilter] = useState(dayKey)
  const [fold, setFold] = useState(loadFold)
  const [expanded, setExpanded] = useState(() => new Set())
  const [cpFilter, setCpFilter] = useState('today')
  const [open, setOpen] = useState(null) // { type: 'node' | 'block' | 'area' | 'meeting' | 'prompt', id }
  // The keyboard cursor: a card in the open space, or a task row inside an
  // open group. Arrow keys move it.
  const [cursor, setCursor] = useState(null) // { kind: 'node', id } | { kind: 'row', key }
  // The prompt view: the editable prompt and the folder a session starts in.
  const [promptDraft, setPromptDraft] = useState(null) // { key, text, path, guessing, folders, launcherUp, launching, back }
  const keysRef = useRef({}) // the keyboard handlers, read by the one keydown listener
  const [focusName, setFocusName] = useState(false)
  const [toast, setToast] = useState(null)
  const [cpDone, setCpDone] = useState(() => new Map()) // Course+ tasks ticked this session
  const [entry, setEntry] = useState('')
  const [entryDom, setEntryDom] = useState(null)
  const [spot, setSpot] = useState(null) // { x, y } for a task typed straight into the open space
  const [picked, setPicked] = useState(() => new Set()) // node ids caught by the last box-select
  const [areaRects, setAreaRects] = useState({}) // area id -> the box drawn around its groups
  // A block being made straight on the calendar: { start, dur, drawing }.
  // `drawing` is true while the pointer is still down and dragging out the length.
  const [calSpot, setCalSpot] = useState(null)
  const [nowMin, setNowMin] = useState(() => new Date().getHours() * 60 + new Date().getMinutes())

  const tableRef = useRef(null)
  const gridRef = useRef(null)
  const suppressClick = useRef(false)
  const toastTimer = useRef(null)

  useEffect(() => M.saveLayout(localStorage, layout), [layout])
  useEffect(() => {
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(fold)) } catch { /* private window */ }
  }, [fold])
  useEffect(() => {
    const tick = () => {
      setNowMin(new Date().getHours() * 60 + new Date().getMinutes())
      setToday(todayISO())
      setTomorrow(tomorrowISO())
    }
    const t = setInterval(tick, 60 * 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  const say = useCallback((msg) => {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3600)
  }, [])

  // ─────────── Course+ projects ───────────

  const projects = useMemo(() => {
    const out = []
    for (const pl of course.pillars) {
      for (const p of pl.projects ?? []) {
        const tasks = [...(p.tasks ?? [])].sort(
          (a, b) =>
            cpRank(a, today) - cpRank(b, today) ||
            (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) ||
            (cpDue(a) || '9999').localeCompare(cpDue(b) || '9999') ||
            (a.sort ?? 0) - (b.sort ?? 0)
        )
        out.push({ id: p.id, name: p.name, pillar: pl.id === 'arrow' ? 'arrow' : pl.id, tasks, top: tasks.length ? cpRank(tasks[0], today) : 9 })
      }
    }
    // Projects holding something in focus now or due today float up; the
    // order Course+ gives is kept otherwise (stable sort).
    return out.sort((a, b) => Math.min(a.top, 2) - Math.min(b.top, 2))
  }, [course.pillars, today])

  const workWords = useMemo(() => {
    const words = new Set()
    for (const p of projects) if (p.pillar === 'arrow') for (const w of M.significantWords(p.name)) words.add(w)
    return words
  }, [projects])

  // ─────────── every task, from every source, by key ───────────

  const tasks = useMemo(() => {
    const m = new Map()
    const now = new Date()
    const kindOf = (key, title) => {
      const stored = layout.kinds[key]
      if (stored !== undefined) return stored === 'none' ? null : stored
      return M.guessKind(title)
    }
    const pillarOf = (key, title) => ((layout.doms[key] ?? M.guessDom(title, workWords)) === 'work' ? 'arrow' : 'life')
    for (const r of rem.rows) {
      const key = r.key
      m.set(key, {
        key, src: 'rem', title: r.title, due: r.dueDate, section: M.sectionOf(r.dueDate, now), late: -(daysFromToday(r.dueDate, now) ?? 0),
        done: r.completed, row: r, pillar: pillarOf(key, r.title), kind: kindOf(key, r.title),
      })
    }
    for (const p of layout.pending) {
      m.set(p.key, {
        key: p.key, src: 'pending', title: p.title, due: p.due, section: M.sectionOf(p.due, now), late: 0,
        done: false, pillar: pillarOf(p.key, p.title), kind: kindOf(p.key, p.title),
      })
    }
    for (const p of projects) {
      for (const t of p.tasks) {
        const key = `c:${t.id}`
        m.set(key, { key, src: 'cp', id: t.id, title: t.label, proj: p.name, projId: p.id, status: t.status, deferred: !!t.deferred, cpDue: cpDue(t), done: false, pillar: p.pillar, kind: kindOf(key, t.label) })
      }
    }
    for (const [key, t] of cpDone) if (!m.has(key)) m.set(key, { ...t, done: true })
    return m
  }, [rem.rows, layout.pending, layout.kinds, layout.doms, projects, cpDone, workWords])

  // Forget layout for tasks that are gone, and swap placeholder reminders for
  // the real ones once Apple has created them. Guarded on a finished, clean
  // load: pruning against a list that is still loading would wipe the board.
  const loaded = !rem.loading && !course.loading && !rem.error && !course.error
  useEffect(() => {
    if (!loaded) return
    setLayout((prev) => {
      const swapped = M.reconcilePending(prev, rem.rows)
      const valid = new Set([...tasks.keys(), ...swapped.pending.map((p) => p.key), ...rem.rows.map((r) => r.key)])
      const next = M.pruneLayout(swapped, valid, [today, tomorrow])
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next
    })
  }, [loaded, rem.rows, tasks, today, tomorrow])

  const itemKey = useCallback(
    (item) => {
      const key = item.cpTaskId ? `c:${item.cpTaskId}` : layout.links[item.id]
      return key && tasks.has(key) ? key : null
    },
    [layout.links, tasks]
  )

  // Where each task currently sits, so the menu can say so and a task is never
  // offered twice.
  const todayItems = dayToday.items
  const tomItems = dayTom.items
  const where = useMemo(() => {
    const m = new Map()
    for (const [k, d] of [['today', today], ['tom', tomorrow]]) {
      for (const n of M.dayNodes(layout, d)) for (const key of n.items) m.set(key, { day: k, type: 'node', id: n.id })
    }
    for (const [k, list] of [['today', todayItems], ['tom', tomItems]]) {
      for (const it of list) {
        const key = itemKey(it)
        if (key) m.set(key, { day: k, type: 'block', id: it.blockId })
      }
    }
    return m
  }, [layout, today, tomorrow, todayItems, tomItems, itemKey])

  const nodes = M.dayNodes(layout, date)
  const areas = M.dayAreas(layout, date)

  // A task can sit in the open space AND in a calendar block at the same time:
  // putting it on the calendar does not take it off the board. These say where
  // it is on each.
  const nodeOfKey = new Map()
  for (const n of nodes) for (const k of n.items) nodeOfKey.set(k, n)
  const schedOf = new Map() // key -> { start, blockId } for this day's blocks
  for (const it of day.items) {
    if (it.done) continue
    const k = itemKey(it)
    const b = k && day.blocks.find((x) => x.id === it.blockId)
    if (b) schedOf.set(k, { start: b.start, blockId: b.id })
  }
  // The section a block item belongs under: the name of the group it sits in
  // on the board. A block made from an area keeps its groups apart this way.
  const sectionOfItem = (it) => {
    const n = nodeOfKey.get(itemKey(it))
    return n?.group ? n.name : null
  }

  // An area is drawn as a box around wherever its groups currently sit. The
  // groups size themselves to their content, so the box is measured from the
  // page after each render rather than guessed.
  useLayoutEffect(() => {
    const table = tableRef.current
    if (!table) return
    const next = {}
    for (const a of areas) {
      const els = a.nodes.map((id) => table.querySelector(`[data-node="${id}"]`)).filter(Boolean)
      if (!els.length) continue
      const left = Math.min(...els.map((el) => el.offsetLeft))
      const top = Math.min(...els.map((el) => el.offsetTop))
      const right = Math.max(...els.map((el) => el.offsetLeft + el.offsetWidth))
      const bottom = Math.max(...els.map((el) => el.offsetTop + el.offsetHeight))
      const y = Math.max(0, top - 40)
      next[a.id] = { x: Math.max(0, left - 12), y, w: right - left + 32, h: bottom - y + 20 }
    }
    setAreaRects((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  })
  const tableWidth = () => tableRef.current?.clientWidth || 700

  // ─────────── undo ───────────
  //
  // Every action the Board takes records a step: the layout as it was, plus a
  // function for each change it sent somewhere else (a due date, a tick, a
  // block). Cmd+Z pops the last step, puts the layout back and runs those
  // functions newest first.
  //
  // One gesture is one step even when it calls several helpers (pushing a
  // group moves it off the board AND changes due dates). `begin` hands back the
  // step already open in this tick, and helpers that run after an `await` are
  // passed the step explicitly.
  const undoStack = useRef([])
  const openStep = useRef(null)
  const layoutNow = useRef(layout)
  useEffect(() => {
    layoutNow.current = layout
  })

  const begin = (label) => {
    if (openStep.current) return openStep.current
    const step = { label, layout: layoutNow.current, extras: [] }
    undoStack.current.push(step)
    if (undoStack.current.length > 60) undoStack.current.shift()
    openStep.current = step
    setTimeout(() => {
      if (openStep.current === step) openStep.current = null
    }, 0)
    return step
  }
  // A step nobody will ever undo: used when an undo replays an action.
  const noStep = () => ({ extras: [] })

  const undo = async () => {
    const step = undoStack.current.pop()
    if (!step) return say('Nothing to undo.')
    setLayout(step.layout)
    let note = null
    for (const fn of [...step.extras].reverse()) {
      try {
        note = (await fn()) || note
      } catch (err) {
        console.error('undo', err)
        note = 'Part of that could not be undone. Check your connection.'
      }
    }
    say(note || `Undid: ${step.label}.`)
  }

  // ─────────── actions ───────────

  // Dragging a reminder onto a day is a decision about when to do it, so its
  // due date follows. An overdue reminder laid out for today is left alone:
  // it is already on today's list and its original date is information.
  const reschedule = (keys, dKey, step) => {
    const target = dKey === 'today' ? today : tomorrow
    for (const key of keys) {
      const t = tasks.get(key)
      if (t?.src !== 'rem') continue
      if (dKey === 'today' ? t.due > today : t.due !== tomorrow) setDueWithUndo(t.row, target, step)
    }
  }

  const setDueWithUndo = (row, target, step) => {
    if (row.dueDate === target) return
    rem.setDue(row, target)
    step.extras.push(() => rem.setDue({ ...row, dueDate: target }, row.dueDate))
  }

  const usable = (keys) => keys.filter((k) => tasks.has(k) && !tasks.get(k).done)
  const taskList = (keys) => keys.map((k) => tasks.get(k)).filter(Boolean)

  const place = (keys, pos, opts = {}) => {
    const ks = usable(keys).filter((k) => where.get(k)?.type !== 'block')
    if (!ks.length) return say('Already on the board.')
    const step = begin('put on the board')
    reschedule(ks, dayKey, step)
    setLayout((prev) =>
      M.placeNode(prev, date, ks, pos ?? M.freeSpot(M.dayNodes(prev, date), tableWidth()), {
        group: opts.group,
        name: opts.name ?? M.groupName(taskList(ks)),
      })
    )
  }

  const absorbInto = (targetId, keys) => {
    const ks = usable(keys)
    if (!ks.length) return
    const step = begin('stack')
    reschedule(ks, dayKey, step)
    const target = nodes.find((n) => n.id === targetId)
    const res = M.absorb(layout, date, targetId, ks, M.groupName(taskList([...(target?.items ?? []), ...ks])))
    setLayout(res.layout)
    if (res.becameGroup) {
      setOpen({ type: 'node', id: targetId })
      setFocusName(true)
      say('Stacked into a group. Type a name, or leave it.')
    }
  }

  // No step of its own: always part of a larger action.
  const offBoard = (keys) => {
    // The inside view is left alone on purpose. It closes by itself when its
    // group is gone, and it has to stay open while he drags tasks out of it one
    // at a time.
    setLayout((prev) => M.removeKeys(M.removeKeys(prev, today, keys), tomorrow, keys))
  }

  const takeOff = (keys) => {
    begin('take off the board')
    offBoard(keys)
  }

  // A change made straight to the layout (move, rename, ungroup, reorder).
  const layoutStep = (label, fn) => {
    begin(label)
    setLayout(fn)
  }

  const push = (keys, whenId, step) => {
    const dates = M.pushDates()
    const target = dates[whenId]
    const label = { today: 'today', tom: 'tomorrow', weekend: 'the weekend', next: 'next week' }[whenId]
    const s = step ?? begin(`push to ${label}`)
    let moved = 0
    let waiting = 0
    for (const key of keys) {
      const t = tasks.get(key)
      if (t?.src === 'rem') { setDueWithUndo(t.row, target, s); moved++ }
      else if (t?.src === 'pending') waiting++
    }
    offBoard(keys.filter((k) => tasks.get(k)?.src !== 'pending'))
    if (waiting && !moved) return say('That reminder is still syncing to Apple. Try again in a few minutes.')
    const rest = keys.length - moved - waiting
    say(`${moved} ${moved === 1 ? 'reminder' : 'reminders'} now due ${label}. Your phone updates within about five minutes.${rest ? ` ${rest} Course+ went back to the menu.` : ''}`)
  }

  const entriesFor = (ks) => taskList(ks).map((t) => ({ label: t.title, cpTaskId: t.src === 'cp' ? t.id : null }))

  // block_items has no column for "this item is that reminder", so the Board
  // remembers it locally. It is what lets a tick inside a block complete the
  // reminder in Apple.
  const linkItems = (ks, items) => {
    const pairs = taskList(ks).map((t, i) => [items[i]?.id, t]).filter(([id, t]) => id && t.src !== 'cp')
    if (!pairs.length) return
    setLayout((prev) => ({ ...prev, links: { ...prev.links, ...Object.fromEntries(pairs.map(([id, t]) => [id, t.key])) } }))
  }

  // Tasks already in a calendar block on this day, other than `exceptBlock`.
  // Dropping them somewhere new on the calendar MOVES them, so a task is never
  // in two blocks at once.
  const scheduledItems = (d, ks, exceptBlock) =>
    d.items.filter((it) => !it.done && it.blockId !== exceptBlock && ks.includes(itemKey(it)))

  // Take those items out of their old blocks. A block left with nothing in it
  // goes too. Undo puts each one back where it was.
  const detach = async (d, items, step) => {
    const byBlock = new Map()
    for (const it of items) byBlock.set(it.blockId, [...(byBlock.get(it.blockId) ?? []), it])
    for (const [blockId, moving] of byBlock) {
      const all = d.itemsByBlock.get(blockId) ?? []
      const block = d.blocks.find((b) => b.id === blockId)
      const entries = moving.map((it) => ({ label: it.label, cpTaskId: it.cpTaskId }))
      const keys = moving.map(itemKey)
      if (block && all.every((it) => moving.some((m) => m.id === it.id))) {
        await d.deleteBlock(blockId)
        step.extras.push(async () => {
          const res = await d.createBlock({ title: block.title, pillar: block.pillar || block.type, start: block.start, dur: block.dur, entries })
          if (res) linkItems(keys, res.items)
        })
      } else {
        await d.removeItems(moving.map((it) => it.id))
        step.extras.push(async () => linkItems(keys, await d.addItems(blockId, entries)))
      }
    }
  }

  // Putting tasks on the calendar leaves them where they are in the open
  // space; their cards show the time instead.
  const toCalendar = async (keys, y, opts = {}) => {
    const ks = usable(keys)
    if (!ks.length) return
    const step = begin('block time')
    const d = day
    const moving = scheduledItems(d, ks, null)
    const ts = taskList(ks)
    const isGroup = !!opts.group || ks.length > 1
    const dur = M.defaultDuration(ks.length, isGroup)
    const start = M.startFromY(y, dur)
    const res = await d.createBlock({
      title: isGroup ? opts.name || M.groupName(ts) : ts[0].title,
      pillar: M.blockPillar(ts),
      start,
      dur,
      entries: entriesFor(ks),
    })
    if (!res) return say('Could not save the block. Nothing was changed.')
    step.extras.push(() => d.deleteBlock(res.id))
    linkItems(ks, res.items)
    await detach(d, moving, step)
    reschedule(ks, dayKey, step)
    say(`Blocked ${M.fmtTime(start)} to ${M.fmtTime(start + dur)}.${moving.length ? ` Moved ${moving.length} from another block.` : ''}`)
  }

  const intoBlock = async (blockId, keys) => {
    const d = day
    const already = new Set((d.itemsByBlock.get(blockId) ?? []).filter((it) => !it.done).map(itemKey))
    const ks = usable(keys).filter((k) => !already.has(k))
    if (!ks.length) return say('Already in that block.')
    const step = begin('add to the block')
    const moving = scheduledItems(d, ks, blockId)
    const added = await d.addItems(blockId, entriesFor(ks))
    if (!added.length) return say('Could not add to the block. Nothing was changed.')
    step.extras.push(() => d.removeItems(added.map((it) => it.id)))
    linkItems(ks, added)
    await detach(d, moving, step)
    reschedule(ks, dayKey, step)
    setOpen({ type: 'block', id: blockId })
  }

  // A row dropped on another row of the same inside view: change the order.
  // In a group that is layout only. In a calendar block it is the checklist
  // order the phone shows too.
  //
  // An area's inside view lists several groups at once, so there a row can
  // also land in a different group (`secId` names the group when the drop was
  // on its section rather than on a row), and a group's heading can be dragged
  // to change the order of the groups.
  const reorder = (kind, id, targetId, after, secId) => {
    if (kind === 'asec') {
      if (openArea && targetId) layoutStep('reorder the groups', (prev) => M.reorderInArea(prev, date, openArea.id, id, targetId, after))
      return
    }
    if (kind === 'item') {
      const from = nodes.find((n) => n.items.includes(id))
      const to = targetId ? nodes.find((n) => n.items.includes(targetId)) : secId ? nodes.find((n) => n.id === secId) : openNode
      if (!from || !to) return
      if (from.id === to.id) {
        layoutStep('reorder', (prev) => M.reorderInNode(prev, date, to.id, id, targetId, after))
        return
      }
      begin('move to another group')
      const res = M.moveKeyToNode(layout, date, id, to.id, targetId, after, M.groupName(taskList([...to.items, id])))
      setLayout(res.layout)
      if (res.becameGroup) say('Stacked into a group. Open it to name it.')
      return
    }
    if (!openBlock) return
    const d = day
    const ids = (d.itemsByBlock.get(openBlock.id) ?? []).map((it) => it.id)
    const next = M.moveInList(ids, id, targetId, after)
    if (next === ids) return
    begin('reorder').extras.push(() => d.reorderItems(ids))
    d.reorderItems(next)
  }

  // One task dragged out of a calendar block's inside view. It leaves the block
  // first, then goes wherever it was dropped. Only tasks that came from
  // Reminders or Course+ can leave; a step typed into the block has nowhere to go.
  const moveBlockItem = async (itemId, target, targetId, pos) => {
    const d = day
    const item = d.items.find((it) => it.id === itemId)
    const key = item && itemKey(item)
    if (!key) return
    const step = begin('take out of the block')
    await d.removeItems([itemId])
    step.extras.push(async () => {
      const added = await d.addItems(item.blockId, [{ label: item.label, cpTaskId: item.cpTaskId }])
      linkItems([key], added)
    })
    setLayout((prev) => {
      const links = { ...prev.links }
      delete links[itemId]
      const next = { ...prev, links }
      if (target === 'table') {
        if (M.dayNodes(next, date).some((n) => n.items.includes(key))) return next
        return M.placeNode(next, date, [key], pos ?? M.freeSpot(M.dayNodes(next, date), tableWidth()))
      }
      if (target === 'node') return M.absorb(next, date, targetId, [key], 'New group').layout
      return next
    })
    if (target === 'when') push([key], targetId, step)
    else if (target === 'menu') say('Back in the menu.')
  }

  // Take a block's tasks back off the calendar. Only tasks that came from
  // Reminders or Course+ can return; steps typed into the block stay in it.
  const unblock = async (blockId, mode, arg) => {
    const d = day
    const items = d.itemsByBlock.get(blockId) ?? []
    const back = items.filter((it) => !it.done && itemKey(it))
    if (!back.length) return say('Nothing in this block came from Reminders or Course+, so it stays on the calendar.')
    const step = begin('take off the calendar')
    const keys = back.map(itemKey)
    const entries = back.map((it) => ({ label: it.label, cpTaskId: it.cpTaskId }))
    const block = d.blocks.find((b) => b.id === blockId)
    const whole = back.length === items.length
    if (whole) await d.deleteBlock(blockId)
    else await d.removeItems(back.map((it) => it.id))
    step.extras.push(async () => {
      if (whole && block) {
        const res = await d.createBlock({ title: block.title, pillar: block.pillar || block.type, start: block.start, dur: block.dur, entries })
        if (res) linkItems(keys, res.items)
      } else {
        linkItems(keys, await d.addItems(blockId, entries))
      }
    })
    setLayout((prev) => {
      const links = { ...prev.links }
      for (const it of back) delete links[it.id]
      const next = { ...prev, links }
      if (mode !== 'node') return next
      // Tasks still sitting in the open space stay in their groups; only the
      // ones that are not on the board come back as a new card.
      const onBoard = new Set(M.dayNodes(next, date).flatMap((n) => n.items))
      const loose = keys.filter((k) => !onBoard.has(k))
      if (!loose.length) return next
      return M.placeNode(next, date, loose, arg ?? M.freeSpot(M.dayNodes(next, date), tableWidth()), { group: loose.length > 1, name: block?.title })
    })
    setOpen(null)
    if (mode === 'push') push(keys, arg, step)
    else say(mode === 'node' ? 'Back in the open space.' : 'Back in the menu.')
  }

  // The groups caught by a box-select become one named area.
  const groupPicked = (name) => {
    if (!picked.size) return
    layoutStep('group into an area', (prev) => M.makeArea(prev, date, [...picked], name))
    setPicked(new Set())
  }

  const areaKeys = (area) => area.nodes.flatMap((id) => nodes.find((n) => n.id === id)?.items ?? [])

  // Hide a calendar event from this day's plan. The event itself is not
  // touched: Today does not own calendar rows and the sync would bring a
  // deleted one straight back, so this is the same per-device "remove" the
  // phone app uses.
  const removeMeeting = (m) => {
    const d = day
    begin('remove the event').extras.push(() => d.restoreMeeting(m))
    d.dismissMeeting(m)
    setOpen(null)
    say('Removed from this day. Cmd+Z brings it back.')
  }

  // Move, stretch or rename a block.
  const changeBlock = (block, patch, label) => {
    const d = day
    const old = { start: block.start, dur: block.dur, title: block.title }
    begin(label).extras.push(() => d.updateBlock(block.id, old))
    d.updateBlock(block.id, patch)
  }

  const removeEmptyBlock = (block) => {
    const d = day
    begin('delete the block').extras.push(() =>
      d.createBlock({ title: block.title, pillar: block.pillar || block.type, start: block.start, dur: block.dur })
    )
    d.deleteBlock(block.id)
    setOpen(null)
  }

  const addStep = async (blockId, label) => {
    const d = day
    const step = begin('add a step')
    const added = await d.addItems(blockId, [{ label }])
    if (added.length) step.extras.push(() => d.removeItems(added.map((it) => it.id)))
  }

  // Ticking is its own inverse, so undoing a tick ticks again. The replay goes
  // through `live` because by then this render's `tasks` is out of date.
  const tickTask = async (key, step) => {
    const t = tasks.get(key)
    if (!t) return
    if (t.src === 'pending') return say('That reminder is still syncing to Apple. Try again in a few minutes.')
    const s = step ?? begin(t.done ? 'reopen' : 'tick')
    // A task sitting in a calendar block is ticked through its block item, so
    // the block's checklist (here and on the phone) agrees with the source.
    const w = where.get(key)
    if (w?.type === 'block') {
      const d = w.day === 'today' ? dayToday : dayTom
      const item = d.items.find((it) => itemKey(it) === key && it.done === t.done)
      if (item) return tickItem(item, w.day, s)
    }
    s.extras.push(() => live.current.tickTask(key, noStep()))
    if (t.src === 'rem') {
      rem.setCompleted(t.row, !t.done)
      say(t.done ? 'Reopened in Reminders.' : 'Done. Reminders on your phone updates within about five minutes.')
      return
    }
    const next = !t.done
    setCpDone((prev) => {
      const m = new Map(prev)
      if (next) m.set(key, t)
      else m.delete(key)
      return m
    })
    // Undoing a tick puts the task back in the lane it came from. The generic
    // "not done" patch would drop a Now task into the Icebox.
    let ok = true
    if (next) ok = await setCourseTaskDone(t.id, true)
    else await course.updateTaskStatus(t.id, t.deferred ? 'deferred' : t.status)
    await course.refresh()
    say(ok ? (next ? 'Done in Course+.' : 'Reopened in Course+.') : 'Course+ did not accept that. Check your connection.')
  }

  const tickItem = async (item, dk = dayKey, step) => {
    const d = dk === 'today' ? dayToday : dayTom
    const s = step ?? begin(item.done ? 'reopen' : 'tick')
    s.extras.push(() => {
      const L = live.current
      const now = L.days[dk].items.find((it) => it.id === item.id)
      return now ? L.tickItem(now, dk, noStep()) : null
    })
    const next = await d.toggleItem(item)
    const key = itemKey(item)
    const t = key && tasks.get(key)
    if (t?.src === 'rem') rem.setCompleted(t.row, next)
    if (t?.src === 'cp') {
      setCpDone((prev) => {
        const m = new Map(prev)
        if (next) m.set(key, t)
        else m.delete(key)
        return m
      })
      course.refresh()
    }
  }

  // `intoNode`: add the new reminder straight into that group (or onto that
  // single task, which makes the pair a group) instead of placing it by position.
  const addReminder = (title, due, pos, dom, intoNode) => {
    const key = `p:${M.newId()}`
    const step = begin('add')
    // Apple only creates the reminder on the Mac agent's next run. Until then
    // the request can still be pulled back, which is what undo does. After
    // that the reminder is real and has to be dealt with in Reminders.
    const requested = rem.create(title, due)
    step.extras.push(async () => {
      const cancelled = await rem.cancelCreate(await requested)
      return cancelled ? null : `Taken off the board. "${title}" was already created in Reminders, so tick or delete it there.`
    })
    setLayout((prev) => {
      let next = { ...prev, pending: [...prev.pending, { key, title, due, at: Date.now() }] }
      if (dom) next = { ...next, doms: { ...next.doms, [key]: dom } }
      if (intoNode) return M.absorb(next, date, intoNode, [key], 'New group').layout
      if (pos === undefined) return next
      return M.placeNode(next, date, [key], pos ?? M.freeSpot(M.dayNodes(next, date), tableWidth()))
    })
    say(`Added to Reminders, due ${M.shortDate(due)}. It reaches your phone within about five minutes.`)
  }

  // Something typed straight onto the calendar: a block at that time, named as
  // typed, as long as it was dragged out (half an hour for a plain click). It is a block and nothing else. It does
  // not create a reminder, so it shows on the phone's day grid but not in Apple
  // Reminders. Tasks can be dropped into it afterwards.
  const addBlock = async (title, start, dur = 30) => {
    const d = day
    const step = begin('add a block')
    const res = await d.createBlock({
      title,
      pillar: M.guessDom(title, workWords) === 'work' ? 'arrow' : 'life',
      start,
      dur,
    })
    if (!res) return say('Could not save the block. Nothing was changed.')
    step.extras.push(() => d.deleteBlock(res.id))
    say(`Added ${M.fmtTime(start)} to ${M.fmtTime(start + dur)}. Pull an edge to change it.`)
  }

  const addCourseTask = async (project, title) => {
    const step = begin('add to Course+')
    const id = await createCourseTask(project.id, title)
    if (!id) return say('Course+ did not accept that. Check your connection.')
    // The exact row this just made, and nothing else.
    step.extras.push(async () => {
      await deleteCourseTask(id)
      await course.refresh()
    })
    await course.refresh()
    say(`Added to ${project.name} in Course+.`)
  }

  const cycleKind = (key) => {
    const cur = tasks.get(key)?.kind ?? null
    const order = [null, ...M.KINDS]
    const next = order[(order.indexOf(cur) + 1) % order.length]
    begin('change the kind of work')
    setLayout((prev) => ({ ...prev, kinds: { ...prev.kinds, [key]: next ?? 'none' } }))
  }

  const setStart = (key, text) => setLayout((prev) => ({ ...prev, starts: { ...prev.starts, [key]: text } }))
  const startOf = (key) => layout.starts[key] ?? M.defaultStart(tasks.get(key)?.title ?? '')

  const promptFor = (key, group, siblingKeys) => {
    const t = tasks.get(key)
    if (!t) return ''
    const projectTasks = t.src === 'cp'
      ? (projects.find((p) => p.id === t.projId)?.tasks ?? []).filter((x) => x.id !== t.id).slice(0, 6).map((x) => x.label)
      : []
    return M.buildPrompt({
      task: t,
      start: startOf(key),
      group,
      siblings: taskList((siblingKeys ?? []).filter((k) => k !== key)).map((s) => s.title),
      projectTasks,
    })
  }

  // Set one kind on these tasks, or clear it when every one already has it
  // (pressing C twice takes Claude work back off).
  const markKind = (keys, kind) => {
    const ks = keys.filter((k) => tasks.has(k))
    if (!ks.length) return
    const off = ks.every((k) => tasks.get(k).kind === kind)
    begin(off ? 'clear the kind of work' : `mark as ${M.KIND_LABEL[kind]}`)
    setLayout((prev) => ({ ...prev, kinds: { ...prev.kinds, ...Object.fromEntries(ks.map((k) => [k, off ? 'none' : kind])) } }))
    say(off ? 'Kind cleared.' : `${ks.length === 1 ? 'Marked' : `Marked ${ks.length}`} as ${M.KIND_LABEL[kind]}.`)
  }

  // Open the prompt view for one task: the prompt to send, and the folder a
  // session would start in. Claude guesses the folder; he confirms or changes it.
  const openPrompt = async (key, group, siblingKeys) => {
    const t = tasks.get(key)
    if (!t) return
    const remembered = layout.folders?.[key] ?? null
    setPromptDraft({ key, text: promptFor(key, group, siblingKeys), path: remembered, guessing: !remembered, folders: [], launcherUp: null, launching: false, back: open })
    setOpen({ type: 'prompt', id: key })
    const up = await launcher.health()
    if (!up) {
      setPromptDraft((d) => (d && d.key === key ? { ...d, launcherUp: false, guessing: false } : d))
      return
    }
    const { folders: list, blocked } = await launcher.folders().catch(() => ({ folders: [], blocked: [] }))
    setPromptDraft((d) => (d && d.key === key ? { ...d, launcherUp: true, folders: list, blocked } : d))
    if (remembered) return
    const path = await launcher
      .guess({ title: t.title, source: t.src === 'cp' ? 'Course+' : 'Apple Reminders', project: t.proj ?? null, group: group ?? null })
      .catch(() => null)
    setPromptDraft((d) => (d && d.key === key && !d.path ? { ...d, path: path ?? list[list.length - 1]?.path ?? null, guessing: false } : d && d.key === key ? { ...d, guessing: false } : d))
  }

  const layoutFolders = (key) => layout.folders?.[key] ?? null

  const closePrompt = () => {
    const back = promptDraft?.back ?? null
    setPromptDraft(null)
    setOpen(back)
  }

  const launchDraft = async () => {
    const d = promptDraft
    if (!d || d.launching || !d.path || !d.text.trim()) return
    const t = tasks.get(d.key)
    setPromptDraft({ ...d, launching: true })
    try {
      const res = await launcher.launch({ prompt: d.text, path: d.path, name: t?.title ?? 'Board task' })
      const folder = d.folders.find((f) => f.path === d.path)?.name ?? d.path
      setLayout((prev) => ({
        ...prev,
        folders: { ...(prev.folders ?? {}), [d.key]: d.path },
        launched: { ...(prev.launched ?? {}), [d.key]: { id: res.id ?? null, at: Date.now(), path: d.path } },
      }))
      setPromptDraft(null)
      setOpen(d.back)
      say(`Started${res.id ? ` session ${res.id}` : ' a session'} in ${folder}. It's in claude agents and on the deck.`)
    } catch (err) {
      setPromptDraft((cur) => (cur ? { ...cur, launching: false } : cur))
      say(`Could not start it: ${err.message}`)
    }
  }

  const copyPrompt = async (key, group, siblingKeys) => {
    const text = promptFor(key, group, siblingKeys)
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      say('Prompt copied.')
    } catch {
      say('The browser blocked the copy. Select the Start text instead.')
    }
  }

  // ─────────── drag, drop and stretch ───────────
  //
  // Pointer events on the document rather than HTML5 drag-and-drop: free
  // placement needs the exact drop point and a ghost that tracks the cursor.
  // The handlers read the latest props through `live` so the listeners are
  // attached once.

  // A Now task ticked this session stays in its focus group as a done row, so
  // its reopen is where it was ticked (and not under All projects).
  const tickedNow = (p) => [...cpDone.values()].filter((t) => t.projId === p.id && isNowTask(t, today) && !p.tasks.some((x) => x.id === t.id))
  const focusGroups = projects
    .map((p) => ({ p, now: p.tasks.filter((t) => isNowTask(t, today)), ticked: tickedNow(p) }))
    .filter((g) => g.now.length || g.ticked.length)
  const focusOf = (p) => p.tasks.filter((t) => isNowTask(t, today))
  const cpOpenOf = (id) => {
    const f = CP_OPEN.find((x) => x.id === id)
    const out = []
    for (const p of projects) for (const t of p.tasks) if (!isNowTask(t, today) && f.test(t, today)) out.push({ t, p })
    return out.sort((a, b) => (cpDue(a.t) || '9999').localeCompare(cpDue(b.t) || '9999'))
  }
  const cpOpen = cpOpenOf(cpFilter)

  const shownTasks = (p) => {
    // Now tasks sit in "In focus now" above, so the project list skips them.
    const rest = p.tasks.filter((t) => !isNowTask(t, today))
    return expanded.has(p.id) ? rest : rest.slice(0, 3)
  }

  const live = useRef({})
  // No dependency list: refreshed after every render, so a drop always acts on
  // the data that is on screen.
  useEffect(() => {
    live.current = {
      nodes, day, days: { today: dayToday, tom: dayTom }, projects, where, tasks, date, tableWidth, shownTasks, focusOf,
      place, absorbInto, takeOff, push, toCalendar, intoBlock, unblock, moveBlockItem, reorder,
      changeBlock, layoutStep, tickTask, tickItem, undo, areas, setPicked,
    }
  })

  useEffect(() => {
    let drag = null
    let ghost = null
    let rz = null
    let mq = null // a box being dragged out on the open space
    const wide = () => !window.matchMedia('(max-width: 820px)').matches
    const clearOver = () => {
      document.querySelectorAll('.bd-over, .bd-sec-over').forEach((n) => n.classList.remove('bd-over', 'bd-sec-over'))
      document.querySelectorAll('.bd-ins-before, .bd-ins-after').forEach((n) => n.classList.remove('bd-ins-before', 'bd-ins-after'))
      document.querySelectorAll('.bd-dropline').forEach((n) => n.remove())
    }
    const dropline = (min, text) => {
      const grid = gridRef.current
      if (!grid) return
      const el = document.createElement('div')
      el.className = 'bd-dropline'
      el.style.top = `${M.yOf(min)}px`
      el.textContent = text
      grid.appendChild(el)
    }
    const targetAt = (x, y) => {
      const el = document.elementFromPoint(x, y)
      if (!el?.closest) return null
      // A row dragged within its own inside view is being reordered.
      if (drag.kind === 'item' || drag.kind === 'bitem') {
        const row = el.closest('.bd-item[data-row]')
        if (row) return row.dataset.row === drag.id ? null : { kind: 'row', el: row, id: row.dataset.row }
        // In an area's inside view, the rest of a group's section means the
        // end of that group.
        const sec = el.closest('.bd-asec[data-sec]')
        if (sec) return { kind: 'rowend', el: null, secEl: sec, sec: sec.dataset.sec }
        if (el.closest('.bd-drawer')) return { kind: 'rowend', el: null }
      }
      // A group's heading dragged inside an area only reorders the groups.
      if (drag.kind === 'asec') {
        const sec = el.closest('.bd-asec[data-sec]')
        return sec && sec.dataset.sec !== drag.id ? { kind: 'sec', el: sec, id: sec.dataset.sec } : null
      }
      const node = el.closest('[data-node]')
      if (node && drag.kind !== 'area' && !(drag.kind === 'node' && node.dataset.node === drag.id)) return { kind: 'node', el: node, id: node.dataset.node }
      const blk = el.closest('[data-blk]')
      if (blk && !(drag.kind === 'blk' && blk.dataset.blk === drag.id)) return { kind: 'blk', el: blk, id: blk.dataset.blk }
      const grid = el.closest('.bd-grid')
      if (grid) return { kind: 'grid', el: grid }
      const when = el.closest('[data-when]')
      if (when) return { kind: 'when', el: when, id: when.dataset.when }
      const menu = el.closest('.bd-menu')
      if (menu) return { kind: 'menu', el: menu }
      const table = el.closest('.bd-table')
      if (table) return { kind: 'table', el: table }
      return null
    }
    const gridY = (e, oy) => e.clientY - oy - gridRef.current.getBoundingClientRect().top

    const down = (e) => {
      if (e.button !== 0 || !wide()) return
      if (e.target.closest('button, input, textarea, a')) return
      // Pressing on empty open space starts a box-select. It only becomes one
      // if the pointer then moves, so a click or a double-click still means
      // what it always did.
      if (e.target === tableRef.current) {
        mq = { sx: e.clientX, sy: e.clientY, el: null }
        return
      }
      const handle = e.target.closest('[data-rz]')
      if (handle) {
        const b = live.current.day.blocks.find((x) => x.id === handle.dataset.id)
        if (!b) return
        rz = { id: b.id, edge: handle.dataset.rz, sy: e.clientY, start: b.start, dur: b.dur, next: null, el: handle.parentNode }
        document.body.classList.add('bd-resizing')
        e.preventDefault()
        return
      }
      const el = e.target.closest('[data-drag]')
      if (!el) return
      const r = el.getBoundingClientRect()
      drag = { el, kind: el.dataset.drag, id: el.dataset.id, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, active: false }
    }

    const move = (e) => {
      if (mq) {
        if (!mq.el) {
          if (Math.abs(e.clientX - mq.sx) + Math.abs(e.clientY - mq.sy) < 6) return
          mq.el = document.createElement('div')
          mq.el.className = 'bd-marquee'
          tableRef.current.appendChild(mq.el)
        }
        e.preventDefault()
        const tr = tableRef.current.getBoundingClientRect()
        const box = {
          left: Math.max(Math.min(mq.sx, e.clientX), tr.left),
          top: Math.max(Math.min(mq.sy, e.clientY), tr.top),
          right: Math.min(Math.max(mq.sx, e.clientX), tr.right),
          bottom: Math.min(Math.max(mq.sy, e.clientY), tr.bottom),
        }
        Object.assign(mq.el.style, {
          left: `${box.left - tr.left}px`,
          top: `${box.top - tr.top}px`,
          width: `${Math.max(box.right - box.left, 0)}px`,
          height: `${Math.max(box.bottom - box.top, 0)}px`,
        })
        tableRef.current.querySelectorAll('[data-node]').forEach((n) => {
          const r = n.getBoundingClientRect()
          n.classList.toggle('bd-picking', r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top)
        })
        return
      }
      if (rz) {
        e.preventDefault()
        const delta = ((e.clientY - rz.sy) / M.HOUR_PX) * 60
        const next = rz.edge === 'bot' ? M.resizeBottom(rz.start, rz.dur, delta) : M.resizeTop(rz.start, rz.dur, delta)
        rz.next = next
        rz.el.style.top = `${M.yOf(next.start)}px`
        rz.el.style.height = `${M.yOf(next.start + next.dur) - M.yOf(next.start) - 2}px`
        clearOver()
        const edge = rz.edge === 'bot' ? next.start + next.dur : next.start
        dropline(edge, `${M.fmtTime(edge)}, ${next.dur} min`)
        return
      }
      if (!drag) return
      if (!drag.active) {
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 6) return
        drag.active = true
        ghost = drag.el.cloneNode(true)
        ghost.classList.add('bd-ghost')
        ghost.classList.remove('open')
        ghost.style.width = `${drag.w}px`
        ghost.style.height = drag.kind === 'blk' ? `${drag.el.getBoundingClientRect().height}px` : ''
        document.querySelector('.board')?.appendChild(ghost)
        drag.el.classList.add('bd-lifting')
        document.body.classList.add('bd-dragging')
      }
      e.preventDefault()
      ghost.style.left = `${e.clientX - drag.ox}px`
      ghost.style.top = `${e.clientY - drag.oy}px`
      const t = targetAt(e.clientX, e.clientY)
      clearOver()
      if (!t) return
      if (t.kind === 'row' || t.kind === 'sec') {
        const r = t.el.getBoundingClientRect()
        t.el.classList.add(e.clientY > r.top + r.height / 2 ? 'bd-ins-after' : 'bd-ins-before')
        return
      }
      if (t.kind === 'rowend') {
        t.secEl?.classList.add('bd-sec-over')
        return
      }
      if (!(t.kind === 'menu' && (drag.kind === 'mtask' || drag.kind === 'mproj' || drag.kind === 'mfocus'))) t.el.classList.add('bd-over')
      if (t.kind === 'grid' || (t.kind === 'blk' && drag.kind === 'blk')) {
        const b = drag.kind === 'blk' ? live.current.day.blocks.find((x) => x.id === drag.id) : null
        const start = M.startFromY(gridY(e, drag.oy), b ? b.dur : 30)
        dropline(start, M.fmtTime(start))
      }
    }

    const up = (e, cancelled) => {
      if (mq) {
        const m = mq
        mq = null
        if (!m.el) return
        const ids = [...tableRef.current.querySelectorAll('.bd-picking')].map((n) => n.dataset.node)
        tableRef.current.querySelectorAll('.bd-picking').forEach((n) => n.classList.remove('bd-picking'))
        m.el.remove()
        suppressClick.current = true
        setTimeout(() => { suppressClick.current = false }, 60)
        live.current.setPicked(new Set(cancelled ? [] : ids))
        return
      }
      if (rz) {
        const r = rz
        rz = null
        document.body.classList.remove('bd-resizing')
        clearOver()
        if (r.next && (r.next.start !== r.start || r.next.dur !== r.dur)) {
          suppressClick.current = true
          setTimeout(() => { suppressClick.current = false }, 60)
          const rb = live.current.day.blocks.find((x) => x.id === r.id)
          if (rb) live.current.changeBlock(rb, r.next, 'stretch the block')
        }
        return
      }
      if (!drag) return
      const d = drag
      if (!d.active) { drag = null; return }
      const t = cancelled ? null : targetAt(e.clientX, e.clientY)
      drag = null
      suppressClick.current = true
      setTimeout(() => { suppressClick.current = false }, 60)
      ghost?.remove()
      ghost = null
      d.el.classList.remove('bd-lifting')
      document.body.classList.remove('bd-dragging')
      clearOver()
      if (!t) return
      const L = live.current
      const tablePos = () => {
        const r = tableRef.current.getBoundingClientRect()
        return M.clampPos(e.clientX - r.left - d.ox, e.clientY - r.top - d.oy, L.tableWidth())
      }

      if (t.kind === 'row' || t.kind === 'rowend' || t.kind === 'sec') {
        const r = t.el?.getBoundingClientRect()
        L.reorder(d.kind, d.id, t.kind === 'rowend' ? null : t.id, !!r && e.clientY > r.top + r.height / 2, t.sec)
        return
      }

      if (d.kind === 'bitem') {
        if (['when', 'table', 'node', 'menu'].includes(t.kind)) L.moveBlockItem(d.id, t.kind, t.id, t.kind === 'table' ? tablePos() : null)
        return
      }

      if (d.kind === 'blk') {
        const b = L.day.blocks.find((x) => x.id === d.id)
        if (!b) return
        if (t.kind === 'grid' || t.kind === 'blk') {
          const start = M.startFromY(gridY(e, d.oy), b.dur)
          if (start !== b.start) L.changeBlock(b, { start }, 'move the block')
        }
        else if (t.kind === 'table' || t.kind === 'node') L.unblock(b.id, 'node', tablePos())
        else if (t.kind === 'when') L.unblock(b.id, 'push', t.id)
        else if (t.kind === 'menu') L.unblock(b.id, 'none')
        return
      }

      const srcNode = d.kind === 'node' ? L.nodes.find((n) => n.id === d.id) : null
      const proj = d.kind === 'mproj' || d.kind === 'mfocus' ? L.projects.find((p) => p.id === d.id) : null
      const area = d.kind === 'area' ? L.areas.find((a) => a.id === d.id) : null
      const keys = area
        ? area.nodes.flatMap((id) => L.nodes.find((n) => n.id === id)?.items ?? [])
        : srcNode
        ? srcNode.items
        : proj
          ? (d.kind === 'mfocus' ? L.focusOf(proj) : L.shownTasks(proj)).map((x) => `c:${x.id}`).filter((k) => !L.where.has(k))
          : [d.id]
      const opts = area ? { group: true, name: area.name } : srcNode ? { group: srcNode.group, name: srcNode.name } : proj ? { group: true, name: proj.name } : {}

      if (t.kind === 'node') L.absorbInto(t.id, keys)
      else if (t.kind === 'blk') L.intoBlock(t.id, keys)
      else if (t.kind === 'grid') L.toCalendar(keys, gridY(e, d.oy), opts)
      else if (t.kind === 'when') L.push(keys, t.id)
      else if (t.kind === 'menu') { if (srcNode || area || d.kind === 'item') L.takeOff(keys) }
      else if (area) {
        const dx = e.clientX - d.sx
        const dy = e.clientY - d.sy
        L.layoutStep('move', (prev) => M.shiftArea(prev, L.date, area.id, dx, dy, L.tableWidth()))
      }
      else if (srcNode) {
        const to = tablePos()
        L.layoutStep('move', (prev) => M.moveNode(prev, L.date, srcNode.id, to))
      }
      else L.place(keys, tablePos(), opts)
    }

    const onUp = (e) => up(e, false)
    const onCancel = (e) => up(e, true)
    const noNative = (e) => { if (e.target.closest?.('[data-drag]')) e.preventDefault() }
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onCancel)
    document.addEventListener('dragstart', noNative)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onCancel)
      document.removeEventListener('dragstart', noNative)
      document.body.classList.remove('bd-dragging', 'bd-resizing')
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      // Cmd+Z (Ctrl+Z elsewhere). Inside a text field the key is left alone so
      // it undoes typing, as it does everywhere else.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (e.target.matches?.('input, textarea')) return
        e.preventDefault()
        live.current.undo?.()
        return
      }
      const K = keysRef.current
      // Cmd+Enter launches from the prompt view, even while typing in it.
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && K.promptOpen) {
        e.preventDefault()
        K.launchDraft?.()
        return
      }
      const typing = e.target.matches?.('input, textarea, select')
      if (e.key === 'Escape') {
        if (typing) { e.target.blur(); return }
        K.keyAction?.('Escape')
        return
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key]
      if (dir) {
        e.preventDefault()
        K.moveCursor?.(dir)
        return
      }
      const k = e.key === 'Enter' ? 'Enter' : e.key.toLowerCase()
      if (['Enter', 'c', 'd', 'p', 'x'].includes(k)) {
        // A focused button keeps Enter for itself.
        if (k === 'Enter' && e.target.closest?.('button, a')) return
        e.preventDefault()
        K.keyAction?.(k)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const clicked = (fn) => (e) => {
    if (suppressClick.current) return
    fn(e)
  }

  // ─────────── derived view data ───────────

  const dates = M.pushDates()
  const pushTargets = [
    { id: 'today', label: 'Today', date: dates.today },
    { id: 'tom', label: 'Tomorrow', date: dates.tom },
    { id: 'weekend', label: 'Weekend', date: dates.weekend },
    { id: 'next', label: 'Next week', date: dates.next },
  ].filter((p) => p.id !== dayKey && !(p.id === 'weekend' && p.date === dates.tom && dayKey === 'tom'))

  const reminders = [...tasks.values()].filter((t) => t.src === 'rem' || t.src === 'pending')
  const inSection = (id) => reminders.filter((t) => t.section === id)
  const sectionDue = {
    today,
    tom: tomorrow,
    week: M.sectionOf(isoDate(addDays(2))) === 'week' ? isoDate(addDays(2)) : null,
    next: dates.next,
  }
  const shownReminders = inSection(remFilter).sort((a, b) => (a.due || '').localeCompare(b.due || '') || a.title.localeCompare(b.title))

  const dayLabel = dayKey === 'today' ? 'today' : 'tomorrow'
  const planned = nodes.reduce((n, x) => n + x.items.length, 0) + day.items.length
  const curDom = entryDom ?? M.guessDom(entry, workWords)

  const openNode = open?.type === 'node' ? nodes.find((n) => n.id === open.id) : null
  const openBlock = open?.type === 'block' ? day.blocks.find((b) => b.id === open.id) : null
  const meetings = M.meetingColumns(day.meetings.filter((m) => m.start + m.dur > M.DAY_START && m.start < M.DAY_END))
  const openArea = open?.type === 'area' ? areas.find((a) => a.id === open.id) : null
  const openMeeting = open?.type === 'meeting' ? day.meetings.find((m) => m.id === open.id) : null
  const gridHeight = M.yOf(M.DAY_END)
  const tableHeight = Math.max(660, nodes.reduce((m, n) => Math.max(m, n.y), 0) + M.NODE_H + 150)

  const whereTag = (key) => {
    const w = where.get(key)
    if (!w) return null
    const there = w.day === dayKey ? '' : w.day === 'today' ? "today's " : "tomorrow's "
    return w.type === 'block' ? `on ${there}calendar` : there ? `on ${there}board` : 'on board'
  }

  const menuRow = (t, sub, projName) => {
    const tag = whereTag(t.key)
    const free = !t.done && !tag
    return (
      <div key={t.key} className={`bd-mrow${sub ? ' sub' : ''}${tag ? ' on' : ''}${t.done ? ' done' : ''}`} {...(free ? { 'data-drag': 'mtask', 'data-id': t.key } : {})}>
        <button type="button" className="bd-check" aria-pressed={t.done} aria-label={`Done: ${t.title}`} onClick={() => tickTask(t.key)} />
        <Dot pillar={t.pillar} />
        <span className="bd-mt">{t.title}{projName && <span className="bd-mproj">{projName}</span>}</span>
        {!t.done && t.late > 0 && <span className="bd-src">{t.late === 1 ? '1 day late' : `${t.late} days late`}</span>}
        {!t.done && t.src === 'pending' && <span className="bd-src">syncing</span>}
        {!t.done && t.src === 'cp' && t.status === 'next' && !tag && <span className="bd-tag">next</span>}
        {!t.done && t.src === 'cp' && t.cpDue && t.cpDue <= today && !tag && <span className="bd-src">{cpDueLabel(t.cpDue, today)}</span>}
        {t.done
          ? <span className="bd-src">{t.src === 'cp' ? 'done in Course+' : 'ticked in Reminders'}</span>
          : tag
            ? <span className="bd-src">{tag}</span>
            : <button type="button" className="bd-plus" title="Put on the board" aria-label={`Put on the board: ${t.title}`} onClick={() => place([t.key])}>+</button>}
      </div>
    )
  }

  const itemProps = (key, group, siblingKeys) => {
    const t = tasks.get(key)
    return {
      pillar: t.pillar,
      source:
        (t.src === 'cp' ? `Course+, ${t.proj}` : t.src === 'pending' ? 'Reminders, syncing' : 'Reminders') +
        (schedOf.has(key) ? `, on calendar ${M.fmtTime(schedOf.get(key).start)}` : ''),
      kind: t.kind,
      start: startOf(key),
      canAct: true,
      onKind: () => cycleKind(key),
      onStart: (text) => setStart(key, text),
      onCopy: () => copyPrompt(key, group, siblingKeys),
      onPrompt: () => openPrompt(key, group, siblingKeys),
      launched: layout.launched?.[key] ?? null,
    }
  }

  // ─────────── keyboard ───────────
  //
  // Arrows move a cursor between cards in the open space, or between the task
  // rows of an open group. Enter opens a group, or the prompt view for a task.
  // C / D / P mark Claude work / Deep work / Physical (again to clear), X ticks,
  // Esc backs out one level.

  const rowKeys = openNode ? openNode.items : []
  const cursorNode = cursor?.kind === 'node' ? nodes.find((n) => n.id === cursor.id) : null
  const cursorRow = cursor?.kind === 'row' && rowKeys.includes(cursor.key) ? cursor.key : null

  const centerOf = (n) => ({ x: n.x + M.NODE_W / 2, y: n.y + M.NODE_H / 3 })

  // The nearest card in that direction, preferring ones straight ahead.
  const nodeToward = (from, dir) => {
    const a = centerOf(from)
    let best = null
    for (const n of nodes) {
      if (n.id === from.id) continue
      const b = centerOf(n)
      const dx = b.x - a.x
      const dy = b.y - a.y
      const ahead = { left: -dx, right: dx, up: -dy, down: dy }[dir]
      const side = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx)
      if (ahead <= 4) continue
      const score = ahead + side * 2
      if (!best || score < best.score) best = { n, score }
    }
    return best?.n ?? null
  }

  const firstNode = () => [...nodes].sort((a, b) => a.y - b.y || a.x - b.x)[0] ?? null

  const moveCursor = (dir) => {
    if (open?.type === 'node' && openNode) {
      if (!rowKeys.length || (dir !== 'up' && dir !== 'down')) return
      const i = cursorRow ? rowKeys.indexOf(cursorRow) : -1
      const next = dir === 'down' ? Math.min(i + 1, rowKeys.length - 1) : Math.max(i - 1, 0)
      setCursor({ kind: 'row', key: rowKeys[next] })
      return
    }
    if (open) return
    const target = cursorNode ? nodeToward(cursorNode, dir) ?? cursorNode : firstNode()
    if (target) setCursor({ kind: 'node', id: target.id })
  }

  // What the keys act on: the task keys under the cursor, and how to give a
  // prompt its context.
  const cursorTarget = () => {
    if (open?.type === 'node' && openNode && cursorRow) {
      return { keys: [cursorRow], single: cursorRow, group: openNode.group ? openNode.name : null, siblings: openNode.items }
    }
    if (!open && cursorNode) {
      return { keys: cursorNode.items, single: cursorNode.items.length === 1 ? cursorNode.items[0] : null, group: cursorNode.group ? cursorNode.name : null, siblings: cursorNode.items, node: cursorNode }
    }
    return null
  }

  const keyAction = (key) => {
    if (key === 'Escape') {
      if (open?.type === 'prompt') return closePrompt()
      if (open?.type === 'node' && openNode) {
        setOpen(null)
        setCursor({ kind: 'node', id: openNode.id })
        return
      }
      if (open) return setOpen(null)
      return setCursor(null)
    }
    const tg = cursorTarget()
    if (!tg) return
    if (key === 'Enter') {
      if (tg.node && tg.node.group) {
        setOpen({ type: 'node', id: tg.node.id })
        setCursor(tg.node.items.length ? { kind: 'row', key: tg.node.items[0] } : null)
        return
      }
      if (tg.single) return openPrompt(tg.single, tg.group, tg.siblings)
      return
    }
    if (key === 'c' || key === 'd' || key === 'p') {
      const kind = { c: 'claude', d: 'deep', p: 'phys' }[key]
      return markKind(tg.keys.filter((k) => !tasks.get(k)?.done), kind)
    }
    if (key === 'x') {
      if (!tg.single) return say('Open the group to tick its tasks one at a time.')
      return tickTask(tg.single)
    }
  }

  useEffect(() => {
    keysRef.current = { moveCursor, keyAction, launchDraft, promptOpen: open?.type === 'prompt' }
  })

  // Keep the cursor on the screen.
  useEffect(() => {
    const el = document.querySelector('.bd-cursor')
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [cursor, open])

  // Projects a reminder in the open group may be a pointer to.
  const related = openNode
    ? [...new Map(
        taskList(openNode.items)
          .filter((t) => t.src !== 'cp')
          .flatMap((t) => M.relatedProjects(t.title, projects))
          .map((p) => [p.id, p])
      ).values()]
        .map((p) => ({ p, free: shownTasks(p).filter((x) => !where.has(`c:${x.id}`)).slice(0, 5) }))
        .filter((x) => x.free.length)
    : []

  const loadError = rem.error || course.error || day.error

  return (
    <div className="board">
      <div className="bd-wrap">
        <header className="bd-head">
          <h1>{M.longDate(date)}</h1>
          <div className="bd-days" role="group" aria-label="Day being planned">
            {[['today', 'Today'], ['tom', 'Tomorrow']].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={dayKey === id} onClick={() => { setDayKey(id); setRemFilter(id); setOpen(null); setSpot(null); setCalSpot(null) }}>{label}</button>
            ))}
          </div>
          <div className="bd-stats">{planned} planned, {day.blocks.length} {day.blocks.length === 1 ? 'block' : 'blocks'}, {day.meetings.length} {day.meetings.length === 1 ? 'meeting' : 'meetings'}</div>
          <div className="bd-spacer" />
          {loadError && <span className="bd-err">Could not load everything: {loadError}</span>}
          <button type="button" className="bd-linkbtn" title="Undo the last action (Cmd+Z)" onClick={undo}>Undo</button>
          <span className="bd-keys" title="Keyboard">Arrows move, Enter opens, C Claude work, D Deep, P Physical, X done, Esc back</span>
          <a className="bd-linkbtn" href="#">Back to Today</a>
        </header>

        <main className="bd-desk">
          <nav className="bd-menu" aria-label="Sources">
            <MustsCard key={date} dateISO={date} mode={dayKey === 'tom' ? 'plan' : 'live'} />

            <div>
              <h2>
                <button type="button" className="bd-fold" aria-expanded={!fold.rem} onClick={() => setFold((f) => ({ ...f, rem: !f.rem }))}><Caret folded={fold.rem} />Reminders</button>
                <span className="bd-src">{inSection(dayKey).filter((t) => !t.done).length} open {dayLabel}</span>
              </h2>
              {!fold.rem && (
                <>
                  <div className="bd-chips">
                    {SECTIONS.map((s) => (
                      <button key={s.id} type="button" className="bd-fchip" aria-pressed={remFilter === s.id} onClick={() => setRemFilter(s.id)}>
                        {s.label} {inSection(s.id).filter((t) => !t.done).length}
                      </button>
                    ))}
                  </div>
                  {rem.loading && !shownReminders.length
                    ? <div className="bd-quiet">Loading reminders.</div>
                    : shownReminders.length
                      ? shownReminders.map((t) => menuRow(t))
                      : <div className="bd-quiet">Nothing due {SECTIONS.find((s) => s.id === remFilter).label.toLowerCase()}.</div>}
                  {sectionDue[remFilter] && (
                    <AddLine placeholder={`Add a reminder for ${M.shortDate(sectionDue[remFilter])}`} onAdd={(v) => addReminder(v, sectionDue[remFilter])} />
                  )}
                </>
              )}
            </div>

            <div>
              <h2>
                <button type="button" className="bd-fold" aria-expanded={!fold.cp} onClick={() => setFold((f) => ({ ...f, cp: !f.cp }))}><Caret folded={fold.cp} />Course+</button>
                <span className="bd-src">{focusGroups.reduce((n, g) => n + g.now.length, 0)} in focus · {projects.length} active</span>
              </h2>
              {!fold.cp && (
                <>
                  {course.loading && !projects.length && <div className="bd-quiet">Loading projects.</div>}

                  <div className="bd-cphead"><span className="bd-mono">In focus now</span><span className="bd-src">{focusGroups.reduce((n, g) => n + g.now.length, 0)} pulled across {focusGroups.length} {focusGroups.length === 1 ? 'project' : 'projects'}</span></div>
                  {!course.loading && !focusGroups.length && <div className="bd-quiet">Nothing pulled into Now in Course+.</div>}
                  {focusGroups.map(({ p, now, ticked }) => {
                    const free = now.filter((t) => !where.has(`c:${t.id}`))
                    return (
                      <div key={p.id}>
                        <div className="bd-phead" {...(free.length ? { 'data-drag': 'mfocus', 'data-id': p.id } : {})}>
                          <Dot pillar={p.pillar} />
                          <span className="bd-pn">{p.name}</span>
                          <span className="bd-src">{now.length} in Now</span>
                          {free.length > 0 && (
                            <button type="button" className="bd-plus" title="Put these on the board as one group" aria-label={`Put ${p.name} focus on the board`} onClick={() => place(free.map((t) => `c:${t.id}`), null, { group: true, name: p.name })}>+</button>
                          )}
                        </div>
                        {now.map((t) => tasks.get(`c:${t.id}`)).filter(Boolean).map((t) => menuRow(t, true))}
                        {ticked.map((t) => menuRow({ ...t, done: true }, true))}
                      </div>
                    )
                  })}

                  <div className="bd-cphead"><span className="bd-mono">Open</span><span className="bd-src">{cpOpen.length} shown</span></div>
                  <div className="bd-chips">
                    {CP_OPEN.map((f) => (
                      <button key={f.id} type="button" className="bd-fchip" aria-pressed={cpFilter === f.id} onClick={() => setCpFilter(f.id)}>
                        {f.label} {cpOpenOf(f.id).length}
                      </button>
                    ))}
                  </div>
                  {cpOpen.length
                    ? cpOpen.map(({ t, p }) => tasks.get(`c:${t.id}`) && menuRow(tasks.get(`c:${t.id}`), false, p.name))
                    : <div className="bd-quiet">Nothing {CP_OPEN.find((f) => f.id === cpFilter).label.toLowerCase()} outside Now.</div>}

                  <div className="bd-cphead"><span className="bd-mono">All projects</span><span className="bd-src">{projects.length}</span></div>
                  {projects.map((p) => {
                    const shown = shownTasks(p)
                    const free = shown.filter((t) => !where.has(`c:${t.id}`))
                    const hidden = p.tasks.filter((t) => !isNowTask(t, today)).length - shown.length
                    return (
                      <div key={p.id}>
                        <div className="bd-phead" {...(free.length ? { 'data-drag': 'mproj', 'data-id': p.id } : {})}>
                          <Dot pillar={p.pillar} />
                          <span className="bd-pn">{p.name}</span>
                          <span className="bd-src">{p.tasks.filter((t) => !isNowTask(t, today)).length} open{focusOf(p).length ? `, ${focusOf(p).length} in Now` : ''}</span>
                          {free.length > 0 && (
                            <button type="button" className="bd-plus" title="Put the listed tasks on the board as one group" aria-label={`Put ${p.name} on the board`} onClick={() => place(free.map((t) => `c:${t.id}`), null, { group: true, name: p.name })}>+</button>
                          )}
                        </div>
                        {shown.map((t) => tasks.get(`c:${t.id}`)).filter(Boolean).map((t) => menuRow(t, true))}
                        {[...cpDone.values()].filter((t) => t.projId === p.id && !isNowTask(t, today) && !p.tasks.some((x) => x.id === t.id)).map((t) => menuRow({ ...t, done: true }, true))}
                        {(hidden > 0 || expanded.has(p.id)) && (
                          <button type="button" className="bd-more" onClick={() => setExpanded((prev) => { const s = new Set(prev); if (s.has(p.id)) s.delete(p.id); else s.add(p.id); return s })}>
                            {expanded.has(p.id) ? 'Show fewer' : `${hidden} more`}
                          </button>
                        )}
                        <AddLine sub placeholder={`Add a task to ${p.name}`} onAdd={(v) => addCourseTask(p, v)} />
                      </div>
                    )
                  })}
                </>
              )}
            </div>
          </nav>

          <section className="bd-tablecol" aria-label="Open space">
            <form
              className="bd-entry"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault()
                const v = entry.trim()
                if (!v) return
                addReminder(v, date, null, curDom)
                setEntry('')
                setEntryDom(null)
              }}
            >
              <input type="text" value={entry} placeholder={`Add a task for ${dayLabel}, or double-click the open space`} aria-label={`Add a task for ${dayLabel}`} onChange={(e) => setEntry(e.target.value)} />
              <button type="button" className="bd-domchip" title="Click to switch between Work and Life" onClick={() => setEntryDom(curDom === 'work' ? 'life' : 'work')}>
                <Dot pillar={curDom === 'work' ? 'arrow' : 'life'} />{curDom === 'work' ? 'Work' : 'Life'}
              </button>
            </form>

            <div
              className="bd-table"
              ref={tableRef}
              style={{ minHeight: tableHeight }}
              onClick={clicked((e) => { if (e.target === tableRef.current) { setOpen(null); setPicked(new Set()) } })}
              onDoubleClick={(e) => {
                if (e.target !== tableRef.current) return
                const r = tableRef.current.getBoundingClientRect()
                setSpot(M.clampPos(e.clientX - r.left - 12, e.clientY - r.top - 16, tableWidth()))
              }}
            >
              <span className="bd-hint bd-mono">Open space</span>
              {!nodes.length && !spot && (
                <div className="bd-emptyspace">Nothing laid out for {dayLabel} yet. Drag tasks in from the menu, or double-click here to add one.</div>
              )}
              {areas.map((a) => {
                const r = areaRects[a.id]
                if (!r) return null
                const isOpen = open?.type === 'area' && open.id === a.id
                return (
                  <div key={a.id} className={`bd-area${isOpen ? ' open' : ''}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
                    <div
                      className="bd-ahead"
                      data-drag="area"
                      data-id={a.id}
                      tabIndex={0}
                      role="button"
                      aria-label={`Open ${a.name}`}
                      onClick={clicked(() => setOpen({ type: 'area', id: a.id }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') setOpen({ type: 'area', id: a.id }) }}
                    >
                      <span className="bd-aname">{a.name}</span>
                      <span className="bd-ncount">{a.nodes.length} {a.nodes.length === 1 ? 'group' : 'groups'}, {areaKeys(a).length} tasks</span>
                    </div>
                  </div>
                )
              })}
              {picked.size > 0 && (
                <form
                  className="bd-pickbar"
                  autoComplete="off"
                  onSubmit={(e) => { e.preventDefault(); groupPicked(String(new FormData(e.target).get('name') || '')) }}
                >
                  <span className="bd-mono">{picked.size} selected</span>
                  <input
                    name="name"
                    autoFocus
                    placeholder="Name this area"
                    aria-label="Area name"
                    defaultValue={taskList([...picked].flatMap((id) => nodes.find((n) => n.id === id)?.items ?? [])).every((t) => t.pillar === 'arrow') ? 'Arrow' : ''}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setPicked(new Set()) } }}
                  />
                  <button type="submit" className="bd-btn">Group</button>
                  <button type="button" className="bd-btn" onClick={() => setPicked(new Set())}>Cancel</button>
                </form>
              )}
              {nodes.map((n) => {
                const ts = taskList(n.items)
                if (!ts.length) return null
                const isOpen = open?.type === 'node' && open.id === n.id
                return (
                  <div
                    key={n.id}
                    className={`bd-node ${n.group ? 'stack' : 'single'}${isOpen ? ' open' : ''}${picked.has(n.id) ? ' picked' : ''}${cursor?.kind === 'node' && cursor.id === n.id && !open ? ' bd-cursor' : ''}`}
                    data-node={n.id}
                    data-drag="node"
                    data-id={n.id}
                    style={{ left: n.x, top: n.y }}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open ${n.group ? n.name : ts[0].title}`}
                    onClick={clicked(() => setOpen({ type: 'node', id: n.id }))}
                    onKeyDown={(e) => { if (e.key === 'Enter') setOpen({ type: 'node', id: n.id }) }}
                  >
                    {n.group ? (
                      <>
                        <div className="bd-nhead"><span className="bd-nname">{n.name}</span><span className="bd-ncount">{ts.filter((t) => t.done).length}/{ts.length}</span></div>
                        {ts.slice(0, 4).map((t) => (
                          <div key={t.key} className={`bd-pv${t.done ? ' done' : ''}`}>
                            <Dot pillar={t.pillar} />
                            {schedOf.has(t.key) && <span className="bd-time">{M.fmtTime(schedOf.get(t.key).start)}</span>}
                            <span>{t.title}</span>
                          </div>
                        ))}
                        {ts.length > 4 && <div className="bd-src">and {ts.length - 4} more</div>}
                      </>
                    ) : (
                      <>
                        <div className={`bd-ntitle${ts[0].done ? ' done' : ''}`}>{ts[0].title}</div>
                        <div className="bd-nmeta">
                          <Dot pillar={ts[0].pillar} />
                          {ts[0].kind && <span className={`bd-kind ${ts[0].kind}`}>{M.KIND_LABEL[ts[0].kind]}</span>}
                          {ts[0].src === 'cp' && <span className="bd-src">{ts[0].proj}</span>}
                          {ts[0].src === 'pending' && <span className="bd-src">syncing</span>}
                          {schedOf.has(ts[0].key) && <span className="bd-time">{M.fmtTime(schedOf.get(ts[0].key).start)}</span>}
                          {layout.launched?.[ts[0].key] && <span className="bd-agent">agent</span>}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
              {spot && (
                <input
                  className="bd-spotinput"
                  style={{ left: spot.x, top: spot.y }}
                  autoFocus
                  placeholder="New task"
                  aria-label="New task here"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { e.stopPropagation(); setSpot(null) }
                    if (e.key === 'Enter') {
                      const v = e.target.value.trim()
                      if (v) addReminder(v, date, spot)
                      setSpot(null)
                    }
                  }}
                  onBlur={() => setSpot(null)}
                />
              )}
              <div className="bd-pushrow" style={{ gridTemplateColumns: `repeat(${pushTargets.length}, minmax(0, 1fr))` }}>
                {pushTargets.map((p) => (
                  <div key={p.id} className="bd-push" data-when={p.id}><span className="bd-mono">Push to {p.label}</span><span className="bd-mono">{M.shortDate(p.date)}</span></div>
                ))}
              </div>
            </div>
          </section>

          <aside className="bd-calcol" aria-label="Calendar">
            <h2>
              <button type="button" className="bd-fold" aria-expanded={!fold.cal} onClick={() => setFold((f) => ({ ...f, cal: !f.cal }))}><Caret folded={fold.cal} />Calendar</button>
              <span className="bd-src">work + personal</span>
            </h2>
            {!fold.cal && (
              <>
                <div className="bd-lanes"><span className="bd-mono">Your blocks</span><span className="bd-mono">Meetings</span></div>
                <div
                  className="bd-grid"
                  ref={gridRef}
                  style={{ height: gridHeight }}
                  onPointerDown={(e) => {
                    // Click on empty time to make a block there; press and drag
                    // down (or up) to draw its length. Empty time only: the grid
                    // itself or an hour line, never a block or a meeting.
                    // Mouse and pen only, on the wide layout. A finger on the
                    // grid is a scroll, so touch keeps double-tap (below).
                    if (e.button !== 0 || e.pointerType === 'touch' || window.matchMedia('(max-width: 820px)').matches) return
                    if (e.target !== gridRef.current && !e.target.closest('.bd-hr')) return
                    const grid = gridRef.current
                    const minAt = (cy) => M.DAY_START + ((cy - grid.getBoundingClientRect().top) / M.HOUR_PX) * 60
                    const clamp = (m) => Math.max(M.DAY_START, Math.min(m, M.DAY_END))
                    // A click lands on the half hour the pointer is in, not the nearest one.
                    const anchor = clamp(M.DAY_START + Math.floor(((minAt(e.clientY) - M.DAY_START) / 60) * 2) * 30)
                    const sy = e.clientY
                    let dragged = false
                    let spot = { start: Math.min(anchor, M.DAY_END - 30), dur: 30, drawing: true }
                    e.preventDefault()
                    grid.setPointerCapture?.(e.pointerId)
                    const onMove = (ev) => {
                      if (!dragged && Math.abs(ev.clientY - sy) < 5) return
                      dragged = true
                      const at = clamp(minAt(ev.clientY))
                      // Snap to quarter hours; at least 15 minutes either way.
                      // Anchored where the click preview started, so a small
                      // drag does not move the start.
                      const a = Math.min(anchor, M.DAY_END - 15)
                      const b = Math.round(at / 15) * 15
                      const start = Math.min(clamp(Math.min(a, b)), M.DAY_END - 15)
                      const end = clamp(Math.max(a, b, start + 15))
                      spot = { start, dur: Math.max(15, end - start), drawing: true }
                      setCalSpot(spot)
                    }
                    const stop = () => {
                      grid.removeEventListener('pointermove', onMove)
                      grid.removeEventListener('pointerup', onUp)
                      grid.removeEventListener('pointercancel', onCancel)
                    }
                    const onUp = () => { stop(); setCalSpot({ ...spot, drawing: false }) }
                    // A cancelled press (the browser took the gesture) makes nothing.
                    const onCancel = () => { stop(); setCalSpot(null) }
                    grid.addEventListener('pointermove', onMove)
                    grid.addEventListener('pointerup', onUp)
                    grid.addEventListener('pointercancel', onCancel)
                    setCalSpot(spot)
                  }}
                  onDoubleClick={(e) => {
                    // Touch and the narrow layout: double-tap empty time, as before.
                    if (calSpot) return
                    if (e.target !== gridRef.current && !e.target.closest('.bd-hr')) return
                    const y = e.clientY - gridRef.current.getBoundingClientRect().top
                    const start = M.DAY_START + Math.floor((y / M.HOUR_PX) * 2) * 30
                    setCalSpot({ start: Math.max(M.DAY_START, Math.min(start, M.DAY_END - 30)), dur: 30, drawing: false })
                  }}
                >
                  {Array.from({ length: (M.DAY_END - M.DAY_START) / 60 }, (_, i) => M.DAY_START + i * 60).map((m) => (
                    <div key={m} className="bd-hr" style={{ top: M.yOf(m) }}><span>{M.fmtHour(m)}</span></div>
                  ))}
                  {meetings.map((g) => {
                    const top = M.yOf(Math.max(g.start, M.DAY_START))
                    const bottom = M.yOf(Math.min(g.start + g.dur, M.DAY_END))
                    const isOpen = open?.type === 'meeting' && open.id === g.id
                    return (
                      <div
                        key={g.id}
                        className={`bd-mtg${isOpen ? ' open' : ''}`}
                        style={{
                          top,
                          height: Math.max(bottom - top - 2, 14),
                          left: `calc(58% + ${g.col} * (42% / ${g.cols}))`,
                          width: `calc(42% / ${g.cols} - 2px)`,
                        }}
                        title={`${g.title}, ${M.fmtTime(g.start)} to ${M.fmtTime(g.start + g.dur)}`}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open event ${g.title}, ${M.fmtTime(g.start)}`}
                        onClick={clicked(() => setOpen({ type: 'meeting', id: g.id }))}
                        onKeyDown={(e) => { if (e.key === 'Enter') setOpen({ type: 'meeting', id: g.id }) }}
                      >
                        <span className="bd-mtt">{g.title}</span>
                      </div>
                    )
                  })}
                  {day.blocks.filter((b) => b.start + b.dur > M.DAY_START && b.start < M.DAY_END).map((b) => {
                    const its = day.itemsByBlock.get(b.id) ?? []
                    const top = M.yOf(Math.max(b.start, M.DAY_START))
                    const height = M.yOf(Math.min(b.start + b.dur, M.DAY_END)) - top - 2
                    const isOpen = open?.type === 'block' && open.id === b.id
                    return (
                      <div
                        key={b.id}
                        className={`bd-blk p-${b.pillar || b.type || 'life'}${isOpen ? ' open' : ''}`}
                        data-blk={b.id}
                        data-drag="blk"
                        data-id={b.id}
                        style={{ top, height }}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open block ${b.title}, ${M.fmtTime(b.start)}`}
                        onClick={clicked(() => setOpen({ type: 'block', id: b.id }))}
                        onKeyDown={(e) => { if (e.key === 'Enter') setOpen({ type: 'block', id: b.id }) }}
                      >
                        <div className="bd-bhead"><span className="bd-bn">{b.title}</span>{its.length > 0 && <span className="bd-ncount">{its.filter((i) => i.done).length}/{its.length}</span>}</div>
                        {height >= 38 && <span className="bd-src">{M.fmtTime(b.start)} to {M.fmtTime(b.start + b.dur)}</span>}
                        {height >= 56 && (() => {
                          const names = M.blockSections(its.filter((i) => !i.done), sectionOfItem).map((x) => x.name).filter(Boolean)
                          return names.length > 1 ? <span className="bd-bsecs">{names.join(' / ')}</span> : null
                        })()}
                        <span className="bd-rz top" data-rz="top" data-id={b.id} title="Pull to change the start" />
                        <span className="bd-rz bot" data-rz="bot" data-id={b.id} title="Pull to change the end" />
                      </div>
                    )
                  })}
                  {calSpot != null && (
                    <div className="bd-caldraft" style={{ top: M.yOf(calSpot.start), height: M.yOf(calSpot.start + calSpot.dur) - M.yOf(calSpot.start) - 2 }}>
                      <span className="bd-src">{M.fmtTime(calSpot.start)} to {M.fmtTime(calSpot.start + calSpot.dur)}</span>
                    </div>
                  )}
                  {calSpot != null && !calSpot.drawing && (
                    <input
                      className="bd-calinput"
                      style={{ top: M.yOf(calSpot.start) }}
                      autoFocus
                      placeholder={`${M.fmtTime(calSpot.start)} to ${M.fmtTime(calSpot.start + calSpot.dur)}, what is it?`}
                      aria-label={`New block at ${M.fmtTime(calSpot.start)}`}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') { e.stopPropagation(); setCalSpot(null) }
                        if (e.key === 'Enter') {
                          const v = e.target.value.trim()
                          const { start, dur } = calSpot
                          setCalSpot(null)
                          if (v) addBlock(v, start, dur)
                        }
                      }}
                      onBlur={() => setCalSpot(null)}
                    />
                  )}
                  {dayKey === 'today' && nowMin > M.DAY_START && nowMin < M.DAY_END && <div className="bd-now" style={{ top: M.yOf(nowMin) }} />}
                </div>
                <div className="bd-quiet">
                  {day.loading ? 'Loading the calendar.' : 'Meetings come from your calendars and cannot be moved here. Click one to see it or remove it from this day. Drop a task or a stack on the grid to block time, drag a block to move it, pull its top or bottom edge to stretch it. Click an empty time to add something there, or drag down to set how long.'}
                </div>
                {day.hiddenCount > 0 && (
                  <button type="button" className="bd-more" onClick={() => day.restoreHidden()}>
                    {day.hiddenCount} removed from this day. Show {day.hiddenCount === 1 ? 'it' : 'them'} again
                  </button>
                )}
              </>
            )}
          </aside>
        </main>
      </div>

      {openNode && (
        <aside className="bd-drawer" aria-label="Inside view">
          <div className="bd-dtop">
            <span className="bd-mono">{openNode.group ? `Group, ${openNode.items.length} inside` : 'Task'}</span>
            <button type="button" className="bd-linkbtn" onClick={() => setOpen(null)}>Close</button>
          </div>
          {openNode.group && (
            <input
              key={openNode.id}
              className="bd-gname"
              defaultValue={openNode.name}
              aria-label="Group name"
              autoFocus={focusName}
              onFocus={(e) => { if (focusName) { e.target.select(); setFocusName(false) } }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }}
              onBlur={(e) => {
                const v = e.target.value
                if (v.trim() !== openNode.name) layoutStep('rename', (prev) => M.renameNode(prev, date, openNode.id, v))
              }}
            />
          )}
          <div className="bd-dacts">
            {openNode.group && (
              <>
                <button type="button" className="bd-btn" onClick={() => taskList(openNode.items).filter((t) => !t.done).forEach((t) => tickTask(t.key))}>Tick all</button>
                <button type="button" className="bd-btn" onClick={() => { layoutStep('ungroup', (prev) => M.ungroup(prev, date, openNode.id, tableWidth())); setOpen(null) }}>Ungroup</button>
              </>
            )}
            {pushTargets.map((p) => (
              <button key={p.id} type="button" className="bd-btn" onClick={() => push(openNode.items, p.id)}>Push to {p.label}</button>
            ))}
          </div>
          <div>
            {taskList(openNode.items).map((t) => (
              <ItemRow
                key={t.key}
                rowId={t.key}
                cursor={cursorRow === t.key}
                drag={t.done ? null : ['item', t.key]}
                title={t.title}
                done={t.done}
                onTick={() => tickTask(t.key)}
                onTakeOut={openNode.group ? () => layoutStep('take out', (prev) => M.takeOut(prev, date, openNode.id, t.key, tableWidth())) : null}
                {...itemProps(t.key, openNode.group ? openNode.name : null, openNode.items)}
              />
            ))}
          </div>
          <AddLine
            placeholder={openNode.group ? `Add a task to ${openNode.name}` : 'Add a task to group with this one'}
            onAdd={(v) =>
              addReminder(v, date, undefined, taskList(openNode.items).every((t) => t.pillar === 'arrow') ? 'work' : null, openNode.id)
            }
          />
          {related.map(({ p, free }) => (
            <div key={p.id} className="bd-related">
              <span className="bd-mono">Possibly related in Course+, {p.name}</span>
              {free.map((x) => (
                <div key={x.id} className="bd-rel"><span>{x.label}</span><button type="button" className="bd-textbtn" onClick={() => absorbInto(openNode.id, [`c:${x.id}`])}>Pull in</button></div>
              ))}
            </div>
          ))}
        </aside>
      )}

      {open?.type === 'prompt' && promptDraft && (() => {
        const d = promptDraft
        const t = tasks.get(d.key)
        const folderName = d.folders.find((f) => f.path === d.path)?.name
        return (
          <aside className="bd-drawer" aria-label="Prompt">
            <div className="bd-dtop">
              <span className="bd-mono">Prompt</span>
              <button type="button" className="bd-linkbtn" onClick={closePrompt}>Back</button>
            </div>
            <h2 className="bd-dtitle">{t?.title ?? 'Task'}</h2>
            <label className="bd-flabel" htmlFor="bd-folder">Starts in</label>
            {d.launcherUp === false ? (
              <div className="bd-quiet">
                The launcher isn't running on this Mac, so this can only be copied. To launch from here, run
                <code className="bd-code">sh tools/board-launcher/install.sh</code>
                once in the Today repo.
              </div>
            ) : (
              <select
                id="bd-folder"
                className="bd-select"
                value={d.path ?? ''}
                disabled={d.launcherUp !== true}
                onChange={(e) => setPromptDraft({ ...d, path: e.target.value, guessing: false })}
              >
                {!d.path && <option value="">{d.guessing ? 'Claude is picking a folder...' : 'Pick a folder'}</option>}
                {d.path && !d.folders.some((f) => f.path === d.path) && <option value={d.path}>{d.path}</option>}
                {d.folders.map((f) => (
                  <option key={f.path} value={f.path}>{f.name}{f.name.startsWith('No repo') ? '' : `  (${f.path.replace(/^\/Users\/[^/]+/, '~')})`}</option>
                ))}
              </select>
            )}
            {d.blocked?.length > 0 && (
              <div className="bd-quiet">
                macOS is keeping the launcher out of {d.blocked.map((b) => b.replace(/^\/Users\/[^/]+/, '~')).join(' and ')}, so projects there are missing for now.
              </div>
            )}
            {d.guessing && d.launcherUp && <div className="bd-src">Claude is picking a folder. You can choose one yourself.</div>}
            {!d.guessing && folderName && !layoutFolders(d.key) && <div className="bd-src">Claude picked {folderName}. Change it if that's wrong.</div>}
            <textarea
              className="bd-prompt"
              rows={12}
              value={d.text}
              aria-label="Prompt"
              onChange={(e) => setPromptDraft({ ...d, text: e.target.value })}
            />
            <div className="bd-dacts">
              <button type="button" className="bd-btn primary" disabled={d.launcherUp !== true || !d.path || d.launching} onClick={launchDraft}>
                {d.launching ? 'Starting...' : 'Launch'} <span className="bd-kbd">Cmd+Enter</span>
              </button>
              <button
                type="button"
                className="bd-btn"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(d.text); say('Prompt copied.') } catch { say('The browser blocked the copy. Select the text instead.') }
                }}
              >
                Copy
              </button>
            </div>
            <div className="bd-quiet">Launch starts a Claude Code session in the background in that folder, with this prompt. It shows up in claude agents and on the Stream Deck.</div>
          </aside>
        )
      })()}

      {openMeeting && (() => {
        const end = openMeeting.start + openMeeting.dur
        const clash = day.meetings.filter((m) => m.id !== openMeeting.id && m.start < end && openMeeting.start < m.start + m.dur)
        const mine = day.blocks.filter((b) => b.start < end && openMeeting.start < b.start + b.dur)
        return (
          <aside className="bd-drawer" aria-label="Event details">
            <div className="bd-dtop">
              <span className="bd-mono">Calendar event</span>
              <button type="button" className="bd-linkbtn" onClick={() => setOpen(null)}>Close</button>
            </div>
            <h2 className="bd-dtitle">{openMeeting.title}</h2>
            <dl className="bd-facts">
              <dt>When</dt><dd>{M.longDate(date)}, {M.fmtTime(openMeeting.start)} to {M.fmtTime(end)}</dd>
              <dt>Length</dt><dd>{openMeeting.dur} min</dd>
              {clash.length > 0 && <><dt>Overlaps</dt><dd>{clash.map((m) => `${m.title} (${M.fmtTime(m.start)})`).join(', ')}</dd></>}
              {mine.length > 0 && <><dt>Your blocks then</dt><dd>{mine.map((b) => `${b.title} (${M.fmtTime(b.start)})`).join(', ')}</dd></>}
            </dl>
            <div className="bd-dacts">
              <button type="button" className="bd-btn" onClick={() => removeMeeting(openMeeting)}>Remove from my day</button>
            </div>
            <div className="bd-quiet">Removing hides it from this day's plan on this laptop. The event stays on your calendar. Today's calendar feed only carries the title and time, so there is no location, invite list or description to show.</div>
          </aside>
        )
      })()}

      {openArea && (() => {
        const members = openArea.nodes.map((id) => nodes.find((n) => n.id === id)).filter(Boolean)
        const all = taskList(members.flatMap((n) => n.items))
        const todo = all.filter((t) => !t.done)
        const count = (k) => todo.filter((t) => (t.kind ?? null) === k).length
        return (
          <aside className="bd-drawer" aria-label="Area view">
            <div className="bd-dtop">
              <span className="bd-mono">Area, {members.length} {members.length === 1 ? 'group' : 'groups'}, {all.length} tasks</span>
              <button type="button" className="bd-linkbtn" onClick={() => setOpen(null)}>Close</button>
            </div>
            <input
              key={openArea.id}
              className="bd-gname"
              defaultValue={openArea.name}
              aria-label="Area name"
              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }}
              onBlur={(e) => {
                const v = e.target.value
                if (v.trim() && v.trim() !== openArea.name) layoutStep('rename', (prev) => M.renameArea(prev, date, openArea.id, v))
              }}
            />
            <div className="bd-asum">
              <span className="bd-kind claude">Claude work {count('claude')}</span>
              <span className="bd-kind deep">Deep work {count('deep')}</span>
              <span className="bd-kind phys">Physical {count('phys')}</span>
              <span className="bd-src">no kind yet {count(null)}</span>
            </div>
            <div className="bd-dacts">
              <button type="button" className="bd-btn" onClick={() => { layoutStep('ungroup the area', (prev) => M.removeArea(prev, date, openArea.id)); setOpen(null) }}>Ungroup area</button>
              {pushTargets.map((p) => (
                <button key={p.id} type="button" className="bd-btn" onClick={() => push(areaKeys(openArea), p.id)}>Push to {p.label}</button>
              ))}
            </div>
            {members.map((n) => (
              <section key={n.id} className="bd-asec" data-sec={n.id}>
                <div className="bd-asechead" {...(members.length > 1 ? { 'data-drag': 'asec', 'data-id': n.id, title: 'Drag to reorder the groups' } : {})}>
                  <span className="bd-nname">{n.group ? n.name : 'Single task'}</span>
                  <button type="button" className="bd-textbtn" onClick={() => layoutStep('take out of the area', (prev) => M.dropFromArea(prev, date, openArea.id, n.id))}>Take out of {openArea.name}</button>
                </div>
                {taskList(n.items).map((t) => (
                  <ItemRow
                    key={t.key}
                    rowId={t.key}
                    drag={t.done ? null : ['item', t.key]}
                    title={t.title}
                    done={t.done}
                    onTick={() => tickTask(t.key)}
                    {...itemProps(t.key, n.group ? n.name : openArea.name, n.items)}
                  />
                ))}
              </section>
            ))}
          </aside>
        )
      })()}

      {openBlock && (() => {
        const its = day.itemsByBlock.get(openBlock.id) ?? []
        const keys = its.map(itemKey).filter(Boolean)
        return (
          <aside className="bd-drawer" aria-label="Inside view">
            <div className="bd-dtop">
              <span className="bd-mono">Block, {M.fmtTime(openBlock.start)} to {M.fmtTime(openBlock.start + openBlock.dur)}</span>
              <button type="button" className="bd-linkbtn" onClick={() => setOpen(null)}>Close</button>
            </div>
            <input
              key={openBlock.id}
              className="bd-gname"
              defaultValue={openBlock.title}
              aria-label="Block name"
              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }}
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== openBlock.title) changeBlock(openBlock, { title: v }, 'rename the block') }}
            />
            <div className="bd-dacts">
              <span className="bd-mono">Length</span>
              {LENGTHS.map((m) => (
                <button key={m} type="button" className={`bd-btn${openBlock.dur === m ? ' on' : ''}`} onClick={() => changeBlock(openBlock, { dur: m, start: Math.min(openBlock.start, M.DAY_END - m) }, 'change the length')}>{m} min</button>
              ))}
            </div>
            <div className="bd-dacts">
              {keys.length > 0 && <button type="button" className="bd-btn" onClick={() => unblock(openBlock.id, 'node')}>Take off calendar</button>}
              {its.length === 0 && <button type="button" className="bd-btn" onClick={() => removeEmptyBlock(openBlock)}>Delete block</button>}
            </div>
            {!its.length && <div className="bd-quiet">Nothing inside yet. Drop tasks or a stack onto this block, or type a step below.</div>}
            {(() => {
              const sections = M.blockSections(its, sectionOfItem)
              const titled = sections.some((x) => x.name)
              return sections.map((sec) => (
                <div key={sec.name || '_'} className={titled ? 'bd-bsec' : undefined}>
                  {titled && <div className="bd-bsechead">{sec.name || 'Other'}</div>}
                  {sec.items.map((it) => {
                    const key = itemKey(it)
                    const linked = key ? itemProps(key, sec.name || openBlock.title, keys) : { pillar: openBlock.pillar, source: 'Typed into this block', canAct: false }
                    return (
                      <ItemRow
                        key={it.id}
                        rowId={it.id}
                        // Every open row can be dragged to reorder. Only a row that came from
                        // Reminders or Course+ can also leave the block (see moveBlockItem).
                        drag={it.done ? null : ['bitem', it.id]}
                        title={it.label}
                        done={it.done}
                        onTick={() => tickItem(it)}
                        onTakeOut={key ? () => moveBlockItem(it.id, 'table') : null}
                        {...linked}
                      />
                    )
                  })}
                </div>
              ))
            })()}
            <AddLine placeholder="Add a step to this block" onAdd={(v) => addStep(openBlock.id, v)} />
          </aside>
        )
      })()}

      {toast && <div className="bd-toast" role="status">{toast}</div>}
    </div>
  )
}
