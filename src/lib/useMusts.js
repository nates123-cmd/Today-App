// Musts for one day: the 1 to 3 things that gate every fun project session.
// See supabase/migrations/20261221000000_today_musts.sql for the rule.
//
// Named on the Tomorrow plan the night before, checked off on Live. The Mac's
// Claude Code hook reads the same rows through the `today-gate` edge function.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useVisibilityKey } from './useVisibilityKey'

const TABLE = 'today_musts'
export const MUSTS_CAP = 3

function fromRow(r) {
  return {
    id: r.id,
    date: r.date,
    position: r.position,
    label: r.label,
    firstAction: r.first_action || '',
    worst: !!r.worst,
    done: !!r.done,
    carriedCount: r.carried_count || 0,
  }
}

const byPos = (a, b) => a.position - b.position

// The pure rules, exported for tests.
export function canAdd(musts) {
  return musts.length < MUSTS_CAP
}
export function nextPosition(musts) {
  return musts.reduce((m, x) => Math.max(m, x.position + 1), 0)
}

export function useMusts(dateISO) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const visibilityKey = useVisibilityKey()

  const load = useCallback(async () => {
    if (!dateISO) return
    const { data, error } = await supabase
      .from(TABLE)
      .select('*')
      .eq('date', dateISO)
      .order('position', { ascending: true })
    if (error) setError(error.message)
    else {
      setError(null)
      setRows((data ?? []).map(fromRow))
    }
    setLoading(false)
  }, [dateISO])

  useEffect(() => {
    load()
  }, [load, visibilityKey])

  const add = useCallback(
    async ({ label, firstAction = '', carriedCount = 0 }) => {
      const text = (label || '').trim()
      if (!text || !canAdd(rows)) return false
      const { data, error } = await supabase
        .from(TABLE)
        .insert({
          date: dateISO,
          position: nextPosition(rows),
          label: text,
          first_action: firstAction.trim() || null,
          carried_count: carriedCount,
        })
        .select()
        .single()
      if (error) {
        setError(error.message)
        return false
      }
      setRows((prev) => [...prev, fromRow(data)].sort(byPos))
      return true
    },
    [dateISO, rows]
  )

  const patch = useCallback(async (id, fields) => {
    const dbFields = {}
    if ('label' in fields) dbFields.label = fields.label
    if ('firstAction' in fields) dbFields.first_action = fields.firstAction || null
    if ('done' in fields) dbFields.done = fields.done
    if ('worst' in fields) dbFields.worst = fields.worst
    setRows((prev) => prev.map((m) => (m.id === id ? { ...m, ...fields } : m)))
    const { error } = await supabase.from(TABLE).update(dbFields).eq('id', id)
    if (error) setError(error.message)
  }, [])

  const toggleDone = useCallback(
    (id) => {
      const m = rows.find((x) => x.id === id)
      if (m) patch(id, { done: !m.done })
    },
    [rows, patch]
  )

  // Only one worst per day (the DB has a partial unique index). Clear the old
  // one first so the index never sees two.
  const setWorst = useCallback(
    async (id) => {
      const current = rows.find((m) => m.worst)
      if (current && current.id !== id) await patch(current.id, { worst: false })
      const target = rows.find((m) => m.id === id)
      if (target) await patch(id, { worst: !target.worst })
    },
    [rows, patch]
  )

  const remove = useCallback(async (id) => {
    setRows((prev) => prev.filter((m) => m.id !== id))
    const { error } = await supabase.from(TABLE).delete().eq('id', id)
    if (error) setError(error.message)
  }, [])

  return { musts: rows, loading, error, add, patch, toggleDone, setWorst, remove, refresh: load }
}
