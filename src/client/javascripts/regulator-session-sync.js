/**
 * Keeps every open tab of the service signed in or out together.
 *
 * A page with a `/logout` link is treated as signed in. Signing out (clicking
 * that link, or landing on `/signed-out`) sets a flag in `localStorage`, which
 * all tabs on the origin share. Other tabs receive a `storage` event for it and
 * follow the logout link. A tab brought back into view also checks the flag,
 * and re-fetches its own page to catch a session that ended server-side.
 *
 * When `/signed-out` receives a `returnTo` query parameter (used to complete
 * chained sibling-app logouts), it redirects only to allowlisted signed-out
 * paths on the same origin, or between `localhost`/`127.0.0.1` in local dev.
 */

/* global localStorage */
const STORAGE_KEY = 'regulator-auth-revoked'
const LOGOUT_LINK_SELECTOR = 'a[href*="/logout"]'
const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1'])
const LOCALHOST_ORIGIN_BASES = new Map([
  ['http://localhost', 'http://localhost'],
  ['https://localhost', 'https://localhost'],
  ['http://127.0.0.1', 'http://127.0.0.1'],
  ['https://127.0.0.1', 'https://127.0.0.1']
])
const ALLOWED_RETURN_PATHS = [
  '/signed-out',
  '/dashboard/signed-out',
  '/manage-waste-dashboard/signed-out',
  '/certificates-of-compliance/signed-out',
  '/packaging-waste-regulators/signed-out'
]
const ALLOWED_LANG_QUERIES = new Map([
  ['cy', '?lang=cy'],
  ['en', '?lang=en']
])
const DIGIT_CHARS = new Map([
  ['0', '0'],
  ['1', '1'],
  ['2', '2'],
  ['3', '3'],
  ['4', '4'],
  ['5', '5'],
  ['6', '6'],
  ['7', '7'],
  ['8', '8'],
  ['9', '9']
])

let logoutUrl = '/logout'

function parseHttpUrl(rawUrl) {
  if (!rawUrl) {
    return null
  }

  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed
      : null
  } catch {
    return null
  }
}

// Reconstruct redirect targets exclusively from hardcoded literals
// (path, lang query, protocol, hostname, and port digits) so no tainted
// query-string data reaches window.location.replace (CodeQL XSS/open-redirect).
function getAllowedReturnPath(pathname) {
  const normalised = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return ALLOWED_RETURN_PATHS.find((allowed) => allowed === normalised) ?? null
}

function getAllowedLangQuery(lang) {
  return ALLOWED_LANG_QUERIES.get(lang) ?? ''
}

function formatLocalPort(rawPort) {
  if (!rawPort) {
    return ''
  }

  let cleanPort = ':'
  for (const char of rawPort) {
    cleanPort += DIGIT_CHARS.get(char)
  }
  return cleanPort
}

function buildLocalDevReturnToUrl(parsed, safePath) {
  const originBase = LOCALHOST_ORIGIN_BASES.get(
    `${parsed.protocol}//${parsed.hostname}`
  )
  const port = formatLocalPort(parsed.port)

  return `${originBase}${port}${safePath}`
}

function getSafeReturnToUrl(rawReturnTo) {
  const parsed = parseHttpUrl(rawReturnTo)
  if (!parsed) {
    return null
  }

  const allowedPath = getAllowedReturnPath(parsed.pathname)
  if (!allowedPath) {
    return null
  }

  const safePath = `${allowedPath}${getAllowedLangQuery(parsed.searchParams.get('lang'))}`
  const { origin: currentOrigin, hostname: currentHostname } = window.location

  if (currentOrigin && parsed.origin === currentOrigin) {
    return safePath
  }

  if (
    LOCALHOST_HOSTNAMES.has(currentHostname) &&
    LOCALHOST_HOSTNAMES.has(parsed.hostname)
  ) {
    return buildLocalDevReturnToUrl(parsed, safePath)
  }

  return null
}

function markAuthRevoked() {
  try {
    localStorage.setItem(STORAGE_KEY, String(Date.now()))
  } catch {
    // localStorage may be unavailable
  }
}

function clearAuthRevoked() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // localStorage may be unavailable
  }
}

function redirectIfRevoked() {
  if (!document.querySelector(LOGOUT_LINK_SELECTOR)) {
    return
  }

  try {
    if (localStorage.getItem(STORAGE_KEY)) {
      window.location.href = logoutUrl
    }
  } catch {
    // localStorage may be unavailable
  }
}

async function recheckAuthOnVisible() {
  if (document.visibilityState !== 'visible') {
    return
  }

  if (!document.querySelector(LOGOUT_LINK_SELECTOR)) {
    return
  }

  try {
    const response = await fetch(
      `${window.location.pathname}${window.location.search}`,
      {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'text/html' }
      }
    )
    const html = await response.text()
    if (!html.includes('/logout')) {
      window.location.reload()
    }
  } catch {
    // fetch may fail when offline
  }
}

export function initRegulatorSessionSync() {
  logoutUrl = '/logout'

  if (window.location.pathname.includes('/signed-out')) {
    markAuthRevoked()

    const returnTo = new URLSearchParams(window.location.search).get('returnTo')
    const safeReturnTo = getSafeReturnToUrl(returnTo)
    if (safeReturnTo) {
      window.location.replace(safeReturnTo)
    }
    return
  }

  const logoutLinks = document.querySelectorAll(LOGOUT_LINK_SELECTOR)

  if (logoutLinks.length > 0) {
    logoutUrl = logoutLinks[0].getAttribute('href') || '/logout'
    clearAuthRevoked()
  }

  logoutLinks.forEach((link) => {
    link.addEventListener('click', () => markAuthRevoked())
  })

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY && event.newValue) {
      redirectIfRevoked()
    }
  })

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      redirectIfRevoked()
      await recheckAuthOnVisible()
    }
  })
}
