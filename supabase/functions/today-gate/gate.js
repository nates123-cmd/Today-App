// Pure gate rule, shared by the edge function and the tests.
//
// open      = every must for the day is done
// closed    = at least one must is open, or it is a weekday and none were named
// weekend   = Sat/Sun with nothing named: open (weekends are walks, not Arrow)
//
// "None named on a weekday" closes the gate on purpose: naming the musts the
// night before is the part of the rule that makes it work, so skipping it
// cannot be the easy way through. Naming them in the morning opens the path to
// "now go do them", which is still the right nudge.

export function weekdayOf(dateISO) {
  // Noon UTC so the weekday never shifts across a timezone boundary.
  return new Date(`${dateISO}T12:00:00Z`).getUTCDay() // 0 Sun .. 6 Sat
}

export function gateState(dateISO, musts) {
  const list = (musts || []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  const open = list.filter((m) => !m.done)
  const wd = weekdayOf(dateISO)
  const weekend = wd === 0 || wd === 6

  if (list.length === 0) {
    return weekend
      ? { open: true, why: 'weekend', musts: list, next: null }
      : { open: false, why: 'none_named', musts: list, next: null }
  }
  if (open.length === 0) return { open: true, why: 'all_done', musts: list, next: null }

  // What to do next: the worst one if it is still open (worst first), else the
  // first open one in order.
  const next = open.find((m) => m.worst) || open[0]
  return { open: false, why: 'musts_open', musts: list, next }
}
