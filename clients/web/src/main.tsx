import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { shareHashFromSearch } from './routes'
import './design-tokens.css'
import './styles.css'
import './conversation.css'
import './settings.css'
import './library.css'
import './command-menu.css'

// Content shared from another app arrives in the query string; it is moved into the hash before anything renders.
const shared = shareHashFromSearch(window.location.search)
if (shared) window.history.replaceState(null, '', window.location.pathname + shared)

const root = document.getElementById('root')
if (!root) throw new Error('缺少应用容器')

// The service worker shows review reminders and an offline page. The app works the same without it.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
