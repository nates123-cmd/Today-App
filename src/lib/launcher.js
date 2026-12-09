// Talks to the Board launcher, a small server on the Mac
// (tools/board-launcher/launcher.py) that can start Claude Code sessions. A
// web page cannot start programs, so everything that launches goes through it.
// When it is not running, every call rejects and the Board falls back to
// copying the prompt.

const BASE = 'http://127.0.0.1:8796'

async function call(path, body, ms) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    const res = await fetch(BASE + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      // Chrome's local network access: says up front that this goes to this
      // machine. Other browsers ignore it.
      targetAddressSpace: 'loopback',
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || `launcher answered ${res.status}`)
    return data
  } finally {
    clearTimeout(timer)
  }
}

export const launcher = {
  health: () => call('/health', null, 1500).then(() => true, () => false),
  // -> { folders, blocked }: `blocked` lists folders macOS has kept the launcher out of
  folders: () => call('/folders', null, 4000).then((d) => ({ folders: d.folders ?? [], blocked: d.blocked ?? [] })),
  // { title, source, project, group } -> folder path
  guess: (task) => call('/guess', task, 70000).then((d) => d.path),
  // { prompt, path, name } -> { id }
  launch: (req) => call('/launch', req, 70000),
}
