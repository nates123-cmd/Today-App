// Data access for the Board (the laptop planning screen).
//
// These hooks are separate from useReminders / usePlacedBlocks / useBlockItems
// on purpose. The phone surfaces fire their writes and move on; the Board has
// to AWAIT them (a block must exist before its items can be inserted, since
// block_items.block_id is a foreign key) and then re-read. Keeping that here
// means the Board cannot change how the phone app behaves.
//
// Every write below is one the phone app already makes, to the same tables in
// the same shape: ticks and due-date changes go through today_reminder_actions
// so the Mac agent applies them to Apple Reminders, Course+ completion uses the
// same patch as useBlockItems.toggleDone, blocks use usePlacedBlocks' row shape.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { useVisibilityKey } from './useVisibilityKey'
import { isoDate, addDays } from './day'
import { dedupeBlocks } from './usePlacedBlocks'
import { useDismissedEvents } from './useDismissedEvents'
import { filterDismissed } from './dismissedEvents'
import { liveElapsed } from './useBlockItems'
import { hourToMin, minToHour } from './boardModel'

const REMINDERS = 'today_reminders'
const ACTIONS = 'today_reminder_actions'
const BLOCKS = 'placed_blocks'
const ITEMS = 'block_items'

function reminderFromRow(row) {
  return {
    id: row.id,
    sourceId: row.source_id,
    title: row.title,
    notes: row.notes,
    dueDate: row.due_date,
    dueTime: row.due_time,
    completed: !!row.completed,
  }
}

// Open, dated reminders due within the next two weeks (overdue included).
// Undated ones are left out: he no longer uses Reminders as a list keeper, and
// the old undated pile is not part of a day plan.
export function useBoardReminders() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const visibilityKey = useVisibilityKey()

  const load = useCallback(async () => {
    const horizon = isoDate(addDays(15))
    const { data, error } = await supabase
      .from(REMINDERS)
      .select('id, source_id, title, notes, due_date, due_time, completed')
      .eq('completed', false)
      .not('due_date', 'is', null)
      .lte('due_date', horizon)
    if (error) {
      setError(error.message)
      setLoading(false)
      return
    }
    setError(null)
    const fresh = (data ?? []).map(reminderFromRow)
    const freshIds = new Set(fresh.map((r) => r.id))
    // Keep what was ticked this session on screen, struck through, so a tick
    // can be undone. The query above only returns open rows.
    setRows((prev) => [...fresh, ...prev.filter((r) => r.completed && !freshIds.has(r.id))])
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load, visibilityKey])

  // Picks up reminders created from the Board once the Mac agent has made them
  // in Apple and pushed them back. The agent runs every five minutes.
  useEffect(() => {
    const t = setInterval(load, 60 * 1000)
    return () => clearInterval(t)
  }, [load])

  const queue = useCallback(async (action, sourceId, payload) => {
    if (action !== 'create' && !sourceId) return
    const row = { action, payload: payload ?? {} }
    if (sourceId) row.source_id = sourceId
    const { error } = await supabase.from(ACTIONS).insert(row)
    if (error) console.error(`today_reminder_actions ${action}`, error)
  }, [])

  // Tick or untick. Flips the row AND queues the Apple write; without the
  // queued action the next push from the Mac would bring the reminder back.
  const setCompleted = useCallback(
    async (reminder, completed) => {
      setRows((prev) => prev.map((r) => (r.id === reminder.id ? { ...r, completed } : r)))
      const { error } = await supabase.from(REMINDERS).update({ completed }).eq('id', reminder.id)
      if (error) console.error('today_reminders complete', error)
      await queue(completed ? 'complete' : 'uncomplete', reminder.sourceId)
    },
    [queue]
  )

  const setDue = useCallback(
    async (reminder, dueISO) => {
      if (reminder.dueDate === dueISO) return
      setRows((prev) => prev.map((r) => (r.id === reminder.id ? { ...r, dueDate: dueISO } : r)))
      const { error } = await supabase.from(REMINDERS).update({ due_date: dueISO }).eq('id', reminder.id)
      if (error) console.error('today_reminders set_due', error)
      await queue('set_due', reminder.sourceId, { due: dueISO })
    },
    [queue]
  )

  // Only Apple can create a reminder, so this queues the request. The row
  // shows up in `rows` after the Mac agent's next run.
  const create = useCallback(
    async (title, dueISO) => {
      await queue('create', null, { title, due: dueISO })
    },
    [queue]
  )

  return { rows, loading, error, reload: load, setCompleted, setDue, create }
}

// ─────────── Course+ ───────────

// Same patches useBlockItems.toggleDone sends, so the two agree.
export async function setCourseTaskDone(taskId, done) {
  const patch = done
    ? { done: true, task_status: 'done', next: false }
    : { done: false, task_status: 'backlog', next: false }
  const { error } = await supabase.from('cp_tasks').update(patch).eq('id', taskId)
  if (error) console.error('cp_tasks writeback', error)
  return !error
}

// Mirrors the row Course+'s own createTask (src/lib/db.js) inserts for a plain
// new task. Columns that default there are left to default here too.
export async function createCourseTask(projectId, label) {
  const id = globalThis.crypto.randomUUID()
  const { error } = await supabase
    .from('cp_tasks')
    .insert({ id, project_id: projectId, label, done: false, next: false, sort: 0 })
  if (error) {
    console.error('cp_tasks insert', error)
    return null
  }
  return id
}

// ─────────── one day of blocks ───────────

function blockFromRow(row) {
  return {
    id: row.id,
    type: row.type,
    hour: Number(row.hour),
    start: hourToMin(row.hour),
    dur: row.duration_minutes,
    title: row.title,
    pillar: row.pillar,
    source: row.source,
    sourceId: row.source_id,
  }
}

function itemFromRow(r) {
  return {
    id: r.id,
    blockId: r.block_id,
    position: r.position,
    source: r.source,
    cpTaskId: r.cp_task_id,
    label: r.label,
    done: r.done,
    startedAt: r.started_at,
    elapsedSeconds: r.elapsed_seconds ?? 0,
  }
}

export function useBoardDay(date) {
  const [rows, setRows] = useState([])
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const visibilityKey = useVisibilityKey()
  const { dismissed } = useDismissedEvents(date)

  const reload = useCallback(async () => {
    const [b, i] = await Promise.all([
      supabase.from(BLOCKS).select('*').eq('date', date).order('hour', { ascending: true }),
      supabase.from(ITEMS).select('*').eq('date', date).order('position', { ascending: true }),
    ])
    if (b.error || i.error) {
      setError((b.error || i.error).message)
      setLoading(false)
      return
    }
    setError(null)
    setRows((b.data ?? []).map(blockFromRow))
    setItems((i.data ?? []).map(itemFromRow))
    setLoading(false)
  }, [date])

  useEffect(() => {
    reload()
  }, [reload, visibilityKey])

  const visible = useMemo(() => filterDismissed(dedupeBlocks(rows), dismissed), [rows, dismissed])
  // Calendar events are read-only. Proposals are suggestions the phone app
  // owns ("tapping Propose replaces all of them"), so the Board leaves them out
  // rather than let him plan on top of something that can vanish.
  const meetings = useMemo(() => visible.filter((b) => b.type === 'meeting'), [visible])
  const blocks = useMemo(
    () => visible.filter((b) => b.type !== 'meeting' && b.source !== 'today_proposed'),
    [visible]
  )

  const itemsByBlock = useMemo(() => {
    const m = new Map()
    for (const it of items) {
      const arr = m.get(it.blockId) ?? []
      arr.push(it)
      m.set(it.blockId, arr)
    }
    return m
  }, [items])

  // entries: [{ label, cpTaskId? }]. Returns the inserted items in order, so
  // the caller can remember which reminder each one stands for.
  const addItems = useCallback(
    async (blockId, entries) => {
      if (!entries.length) return []
      const base = (itemsByBlock.get(blockId) ?? []).reduce((m, i) => Math.max(m, i.position + 1), 0)
      const { data, error } = await supabase
        .from(ITEMS)
        .insert(
          entries.map((e, n) => ({
            block_id: blockId,
            date,
            position: base + n,
            source: e.cpTaskId ? 'course' : 'manual',
            cp_task_id: e.cpTaskId ?? null,
            label: e.label,
          }))
        )
        .select()
      if (error) {
        console.error('block_items insert', error)
        setError(error.message)
        return []
      }
      await reload()
      return (data ?? []).map(itemFromRow).sort((a, b) => a.position - b.position)
    },
    [date, itemsByBlock, reload]
  )

  const createBlock = useCallback(
    async ({ title, pillar, start, dur, entries = [] }) => {
      const id = globalThis.crypto.randomUUID()
      const { error } = await supabase.from(BLOCKS).insert({
        id,
        date,
        hour: minToHour(start),
        duration_minutes: dur,
        type: pillar,
        title,
        pillar,
        source: 'today_user',
      })
      if (error) {
        console.error('placed_blocks insert', error)
        setError(error.message)
        return null
      }
      const added = entries.length ? await addItems(id, entries) : []
      if (!entries.length) await reload()
      return { id, items: added }
    },
    [date, addItems, reload]
  )

  // patch: { start?, dur?, title? }. Optimistic, so a drag or a stretch lands
  // where it was dropped without waiting on the network.
  const updateBlock = useCallback(async (id, patch) => {
    setRows((prev) =>
      prev.map((b) =>
        b.id === id
          ? {
              ...b,
              ...(patch.start != null ? { start: patch.start, hour: minToHour(patch.start) } : {}),
              ...(patch.dur != null ? { dur: patch.dur } : {}),
              ...(patch.title != null ? { title: patch.title } : {}),
            }
          : b
      )
    )
    const row = {}
    if (patch.start != null) row.hour = minToHour(patch.start)
    if (patch.dur != null) row.duration_minutes = patch.dur
    if (patch.title != null) row.title = patch.title
    const { error } = await supabase.from(BLOCKS).update(row).eq('id', id)
    if (error) console.error('placed_blocks update', error)
  }, [])

  // block_items cascade with the block.
  const deleteBlock = useCallback(
    async (id) => {
      const { error } = await supabase.from(BLOCKS).delete().eq('id', id)
      if (error) console.error('placed_blocks delete', error)
      await reload()
    },
    [reload]
  )

  const removeItems = useCallback(
    async (ids) => {
      if (!ids.length) return
      const { error } = await supabase.from(ITEMS).delete().in('id', ids)
      if (error) console.error('block_items delete', error)
      await reload()
    },
    [reload]
  )

  // Tick an item inside a block. Completing banks a running stopwatch first,
  // the same as the phone, and carries completion back to Course+.
  const toggleItem = useCallback(async (item) => {
    const next = !item.done
    const banked = next ? liveElapsed(item) : item.elapsedSeconds
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, done: next } : i)))
    const { error } = await supabase
      .from(ITEMS)
      .update({
        done: next,
        done_at: next ? new Date().toISOString() : null,
        started_at: next ? null : item.startedAt,
        elapsed_seconds: banked,
      })
      .eq('id', item.id)
    if (error) console.error('block_items toggle', error)
    if (item.cpTaskId) await setCourseTaskDone(item.cpTaskId, next)
    return next
  }, [])

  return {
    date,
    meetings,
    blocks,
    items,
    itemsByBlock,
    loading,
    error,
    reload,
    createBlock,
    updateBlock,
    deleteBlock,
    addItems,
    removeItems,
    toggleItem,
  }
}
