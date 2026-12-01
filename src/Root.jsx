import { Suspense, lazy, useEffect, useState } from 'react'
import App from './App.jsx'

// The Board is the laptop planning screen. It is loaded only when asked for,
// so the phone app's bundle does not carry it. A hash route, because the
// service worker serves the app shell for every navigation: a second HTML page
// would never be reached once the app is installed.
const Board = lazy(() => import('./surfaces/Board.jsx'))
const isBoard = () => window.location.hash === '#board'

export function Root() {
  const [board, setBoard] = useState(isBoard)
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
