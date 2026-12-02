// Dev-only harness for the Board, reached at /board-preview.html in `vite dev`.
//
// The real app sits behind an email-code AuthGate and reads live data, so the
// Board cannot be looked at, or dragged around, without a login and without
// writing to real reminders. This mounts the REAL Board against the fake
// tables in boardPreviewFetch.js. Not part of the production bundle:
// index.html is the app's only entry.

import './boardPreviewFetch.js' // must stay first, see the note in that file
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './board.css'
import Board from './surfaces/Board.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Board />
  </StrictMode>,
)
