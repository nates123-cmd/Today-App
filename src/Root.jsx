import { Suspense, lazy, useEffect, useState } from 'react'
import App from './App.jsx'

// The Board is the laptop planning screen. It is loaded only when asked for,
// so the phone app's bundle does not carry it. A hash route, because the
// service worker serves the app shell for every navigation: a second HTML page
// would never be reached once the app is installed.
//
// The chunk's filename carries a content hash and a deploy removes the old
// one. A tab opened before the latest deploy would ask for a file that is gone,
// the import would reject during render, and React would unmount the whole app
// to a white page. So a failed import reloads once to pick up the new shell,
// and if that does not help, says so instead of going blank.
const RELOADED = 'today.board.reloaded'
const Board = lazy(() =>
  import('./surfaces/Board.jsx').then(
    (mod) => {
      sessionStorage.removeItem(RELOADED)
      return mod
    },
    () => {
      if (!sessionStorage.getItem(RELOADED)) {
        sessionStorage.setItem(RELOADED, '1')
        window.location.reload()
        return new Promise(() => {}) // the page is reloading
      }
      return { default: BoardUnavailable }
    }
  )
)

function BoardUnavailable() {
  return (
    <div style={{ padding: 32, color: 'var(--ink-primary)', fontFamily: 'var(--font-body)' }}>
      <p>The board could not load. Check your connection, then reload the page.</p>
      <p><a href="#" style={{ color: 'var(--accent)' }}>Back to Today</a></p>
    </div>
  )
}
const isBoard = () => window.location.hash === '#board'

// Installed on a laptop (Chrome "Install", Safari "Add to Dock"), Today is a
// desk app, and the Board is what a desk is for. So an installed window that is
// wide and driven by a mouse or trackpad opens on the Board. Only at launch, and
// only when no screen was asked for: "Back to Today" still works, and a phone,
// an iPad or a plain browser tab is left exactly as it was.
const isDeskApp = () =>
  window.matchMedia('(display-mode: standalone)').matches &&
  window.matchMedia('(min-width: 900px) and (pointer: fine)').matches

function openedOnBoard() {
  if (isDeskApp() && !window.location.hash) window.history.replaceState(null, '', '#board')
  return isBoard()
}

export function Root() {
  const [board, setBoard] = useState(openedOnBoard)
  useEffect(() => {
    const onHash = () => setBoard(isBoard())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  if (!board) return <App />
  return (
    <Suspense fallback={null}>
      <Board />
    </Suspense>
  )
}
