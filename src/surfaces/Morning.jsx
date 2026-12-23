// Morning — page one. Passive grounding.

import React from 'react'
import { IconArrowUR, IconCheck, IconRegen, groundingIcons } from '../icons.jsx'
import { TIDE_BACKFILL, GROUNDING } from '../data.js'
import { useOura } from '../lib/useOura.js'
import { setOuraPat } from '../lib/oura.js'
import { useHabits } from '../lib/useHabits.js'
import { useChallenges } from '../lib/useChallenges.js'
import { MustsCard } from './MustsCard.jsx'
import { todayISO } from '../lib/day.js'

const OURA_FALLBACK = {
  readiness: '—',
  delta: null,
  syncedAtLabel: 'no data',
  rows: [
    { label: 'sleep', value: '—', delta: null },
    { label: 'hrv', value: '—', delta: null },
    { label: 'rhr', value: '—', delta: null },
    { label: 'temp', value: '—', delta: null },
  ],
}

export function Morning({ onOpenYesterday }) {
  const { data: ouraLive, loading: ouraLoading, sync: syncOuraData, hasPat: hasOura } = useOura()
  const { habits, toggle: toggleHabit } = useHabits()
  // Challenges from Ink ride in the same checklist as habits — a deliberate
  // push and a routine both just need a tick before the day gets away.
  const { challenges, toggle: toggleChallenge } = useChallenges()
  const OURA = ouraLive ?? OURA_FALLBACK
  const [backfill, setBackfill] = React.useState(TIDE_BACKFILL);
  const [ouraSyncing, setOuraSyncing] = React.useState(false);
  const [ouraHasKey, setOuraHasKey] = React.useState(hasOura);
  const ouraSyncedAt = ouraLoading ? 'syncing…' : OURA.syncedAtLabel;

  // Prompt for + store an Oura personal access token. Returns true if a key is
  // now set. Used both by the explicit "+ key" affordance and lazily when the
  // re-sync button is tapped with no key yet.
  const promptOuraKey = React.useCallback(() => {
    const entered = window.prompt(
      'Paste your Oura personal access token\n(cloud.ouraring.com → Personal Access Tokens). Leave blank to clear.',
      ''
    );
    if (entered === null) return ouraHasKey; // cancelled — leave as-is
    setOuraPat(entered);
    const now = !!entered.trim();
    setOuraHasKey(now);
    return now;
  }, [ouraHasKey]);

  // Re-sync handler: ensure a key exists (prompt if not), then pull live from
  // Oura and re-read. Surfaces failures via alert rather than failing silently.
  const handleOuraSync = React.useCallback(async () => {
    if (ouraSyncing) return;
    if (!ouraHasKey && !promptOuraKey()) return; // no key, user declined
    setOuraSyncing(true);
    try {
      await syncOuraData();
    } catch (e) {
      window.alert('Oura sync failed: ' + (e?.message || e));
    } finally {
      setOuraSyncing(false);
    }
  }, [ouraSyncing, ouraHasKey, promptOuraKey, syncOuraData]);

  return (
    <div className="page" data-screen-label="01 Morning">
      <div className="morning">
        <div className="morning-header">
          <div className="morning-title">Good morning, Nate</div>
          <div className="morning-time">page 1 of 4</div>
        </div>

        {/* Musts lead the landing page: they gate every project session,
            so they must be the first thing seen, not buried on Live. */}
        <MustsCard dateISO={todayISO()} mode="live" />

        {/* Oura — clickable, links to Tide */}
        <div className="morning-card clickable"
             role="link" tabIndex={0}
             title="Open Tide for full stats"
             onClick={() => console.log('→ Tide')}>
          <div className="morning-card-label">
            <span>Oura · tide</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 10, color: 'var(--ink-tertiary)', fontFamily: 'var(--font-mono)', letterSpacing: '0.05em' }}>
                {ouraSyncing ? 'syncing…' : (ouraHasKey ? ouraSyncedAt : 'no key')}
              </span>
              <span style={{ color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 6 }}>
                {OURA.delta} <span style={{ opacity: 0.7, display: 'flex' }}><IconArrowUR w={10} /></span>
              </span>
              {!ouraHasKey && (
                <button className="regen-btn"
                        title="Add your Oura access token"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); promptOuraKey(); }}
                        style={{ fontSize: 11, fontFamily: 'var(--font-mono)', width: 'auto', padding: '0 6px' }}>
                  + key
                </button>
              )}
              <button className={`regen-btn ${ouraSyncing ? 'spinning' : ''}`}
                      title={ouraHasKey ? 'Pull fresh data from Oura' : 'Add an Oura key, then sync'}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); handleOuraSync(); }}>
                <IconRegen />
              </button>
            </span>
          </div>
          <div className="oura">
            <div className="oura-primary">
              <div className="oura-primary-value">{OURA.readiness}</div>
              <div className="oura-primary-label">readiness</div>
            </div>
            <div className="oura-secondary">
              {OURA.rows.map(row => (
                <div className="oura-row" key={row.label}>
                  <span className="oura-row-label">{row.label}</span>
                  <span className="oura-row-value">
                    {row.value}
                    {row.delta && (
                      <span className={`delta ${row.dir === 'down' ? 'down' : ''}`}>{row.delta}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Tide checklist */}
        <div className="morning-card">
          <div className="morning-card-label">
            <span>tide checklist</span>
            <span>
              {habits.filter(h => h.checked).length + challenges.filter(c => c.checked).length}
              {' / '}
              {habits.length + challenges.length}
            </span>
          </div>
          {/* Challenges sit above the habits: they are the thing being pushed on,
              and they end, so they should be the first tick of the day. */}
          {challenges.map(c => (
            <div key={c.id} className={`tide-item ${c.checked ? 'checked' : ''}`}>
              <button className={`tide-check ${c.checked ? 'checked' : ''}`}
                      onClick={() => toggleChallenge(c.id)}>
                <IconCheck />
              </button>
              <div className="tide-label">
                {c.label}
                <span className="tide-sub">
                  day {c.day}{c.days ? ` of ${c.days}` : ''}{c.streak > 1 ? ` · ${c.streak} day streak` : ''}
                </span>
              </div>
              <div className="tide-tag">{c.tag}</div>
            </div>
          ))}
          {habits.map(h => (
            <div key={h.id} className={`tide-item ${h.checked ? 'checked' : ''}`}>
              <button className={`tide-check ${h.checked ? 'checked' : ''}`}
                      onClick={() => toggleHabit(h.id)}>
                <IconCheck />
              </button>
              <div className="tide-label">{h.label}</div>
              <div className="tide-tag">{h.tag}</div>
            </div>
          ))}

          {backfill.length > 0 && (
            <button className="backfill-note"
                    onClick={() => onOpenYesterday && onOpenYesterday()}>
              <span className="backfill-note-arrow">←</span>
              <span>Yesterday habits and highlight unfilled</span>
            </button>
          )}
        </div>

        {/* Morning grounding */}
        <div className="morning-card">
          <div className="morning-card-label"><span>morning grounding</span></div>
          <div className="grounding-grid">
            {GROUNDING.map((g, i) => {
              const I = groundingIcons[g.name];
              const disabled = !g.action;
              return (
                <button
                  key={i}
                  className="grounding-tile"
                  disabled={disabled}
                  onClick={() => { if (g.action) window.location.href = g.action; }}
                  title={disabled ? 'Not wired up yet' : g.action}
                >
                  {I && <I className="grounding-tile-icon" />}
                  <div>
                    <div className="grounding-tile-name">{g.name}</div>
                    <div className="grounding-tile-src">{g.src}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

