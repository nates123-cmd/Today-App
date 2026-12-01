import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './surfaces.css'
import './surfaces2.css'
import './shell.css'
import './board.css'
import { Root } from './Root.jsx'
import { AuthGate } from './auth/AuthGate.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AuthGate>
      <Root />
    </AuthGate>
  </StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch(() => {})
  })
}
