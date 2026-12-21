// Musts card. Two modes over the same rows:
//
//   plan  (Tomorrow plan)  name up to 3, each with a first physical action,
//                          flag the worst one, carry today's unfinished ones.
//   live  (Live, today)    check them off. No delete here on purpose: the
//                          rule is decided the night before, and deleting a
//                          must at 11 AM is exactly the negotiation it exists
//                          to stop.
//
// The Mac's Claude Code hook blocks personal project sessions until every
// must for the day is done (or a logged `override: <reason>`).

import React from 'react'
import { useMusts, MUSTS_CAP } from '../lib/useMusts.js'
import { todayISO } from '../lib/day.js'

function isWeekend(dateISO) {
  const wd = new Date(`${dateISO}T12:00:00Z`).getUTCDay()
  return wd === 0 || wd === 6
}

function AddForm({ onAdd, slotsLeft, compact }) {
  const [label, setLabel] = React.useState('')
  const [action, setAction] = React.useState('')
  const ready = label.trim() && action.trim()
  const submit = async (e) => {
    e.preventDefault()
    if (!ready) return
    if (await onAdd({ label, firstAction: action })) {
      setLabel('')
      setAction('')
    }
  }
  return (
    <form className={`must-add ${compact ? 'compact' : ''}`} onSubmit={submit}>
      <input
        className="must-input"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder={`must ${MUSTS_CAP - slotsLeft + 1} of ${MUSTS_CAP}`}
        aria-label="must"
      />
      <input
        className="must-input action"
        value={action}
        onChange={(e) => setAction(e.target.value)}
        placeholder="first physical action (open X, write 3 bullets)"
        aria-label="first action"
      />
      <button className="tmrw-btn primary must-add-btn" disabled={!ready} type="submit">
        Add
      </button>
    </form>
  )
}

function ActionEdit({ value, onSave }) {
  // Remounted via `key` when the saved value changes, so no sync effect.
  const [v, setV] = React.useState(value)
  return (
    <input
      className="must-action-edit"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v.trim())}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      placeholder="first physical action"
      aria-label="first action"
    />
  )
}

export function MustsCard({ dateISO, mode = 'live' }) {
  const { musts, loading, error, add, patch, toggleDone, setWorst, remove } = useMusts(dateISO)
  const plan = mode === 'plan'

  // Carry: while planning tomorrow, today's unfinished musts are offered first.
  const today = todayISO()
  const carrySource = useMusts(plan && dateISO !== today ? today : null)
  const carryable = plan
    ? carrySource.musts.filter((m) => !m.done && !musts.some((x) => x.label === m.label))
    : []

  const openCount = musts.filter((m) => !m.done).length
  const slotsLeft = MUSTS_CAP - musts.length
  const weekend = isWeekend(dateISO)

  let status
  if (musts.length === 0) status = weekend ? 'weekend · gate open' : 'none named · gate closed'
  else if (openCount === 0) status = 'all done · fun unlocked'
  else status = `${openCount} open · gate closed`

  return (
    <div className={`musts-card ${openCount === 0 && musts.length ? 'unlocked' : ''}`}>
      <div className="tmrw-step-label">
        <span className="tmrw-step-n">!</span>
        <span className="tmrw-step-title">musts</span>
        <span className="tmrw-step-right">{status}</span>
      </div>

      {musts.map((m) => (
        <div key={m.id} className={`must-row ${m.done ? 'done' : ''}`}>
          {!plan && (
            <button
              className={`must-check ${m.done ? 'on' : ''}`}
              onClick={() => toggleDone(m.id)}
              aria-label={m.done ? `un-check ${m.label}` : `check ${m.label}`}
            />
          )}
          <div className="must-body">
            <div className="must-label">
              {m.label}
              {m.carriedCount > 0 && (
                <span className={`must-carried ${m.carriedCount >= 3 ? 'decide' : ''}`}>
                  {m.carriedCount >= 3 ? `carried ${m.carriedCount}x · do, kill or hand off` : `carried ${m.carriedCount}x`}
                </span>
              )}
            </div>
            {plan ? (
              <ActionEdit key={m.firstAction} value={m.firstAction} onSave={(v) => patch(m.id, { firstAction: v })} />
            ) : (
              m.firstAction && <div className="must-meta">first: {m.firstAction}</div>
            )}
          </div>
          {plan ? (
            <>
              <button
                className={`must-worst ${m.worst ? 'on' : ''}`}
                onClick={() => setWorst(m.id)}
                title="most dreaded: goes in the first work slot"
              >
                worst
              </button>
              <button className="tmrw-list-item-del" onClick={() => remove(m.id)} aria-label={`remove ${m.label}`}>
                ×
              </button>
            </>
          ) : (
            m.worst && <span className="must-worst on static">worst first</span>
          )}
        </div>
      ))}

      {plan && carryable.length > 0 && slotsLeft > 0 && (
        <div className="must-carry">
          <div className="tmrw-brief-head">
            <span>still open today</span>
          </div>
          {carryable.map((m) => (
            <div key={m.id} className="must-row carry">
              <div className="must-body">
                <div className="must-label">{m.label}</div>
                {m.firstAction && <div className="must-meta">first: {m.firstAction}</div>}
              </div>
              <button
                className="must-worst"
                disabled={slotsLeft <= 0}
                onClick={() =>
                  add({ label: m.label, firstAction: m.firstAction, carriedCount: m.carriedCount + 1 })
                }
              >
                carry
              </button>
            </div>
          ))}
        </div>
      )}

      {slotsLeft > 0 && (plan || musts.length === 0) && (
        <AddForm onAdd={add} slotsLeft={slotsLeft} compact={!plan} />
      )}

      {plan && musts.length > 0 && !musts.some((m) => m.worst) && (
        <div className="tmrw-hint">flag the worst one. it goes in the first work slot.</div>
      )}
      {!loading && musts.length === 0 && (
        <div className="tmrw-hint">
          {plan
            ? 'name 1 to 3. no project session opens until they are done.'
            : weekend
              ? 'nothing named. weekend, so the gate is open.'
              : 'nothing named for today, so the gate is closed. name them now.'}
        </div>
      )}
      {error && <div className="tmrw-hint must-error">{error}</div>}
    </div>
  )
}
