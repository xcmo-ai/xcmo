// The smallest site with "Sign in with xcmo". Everything is kept in memory; yours would be in your database.
//   XCMO_ISSUER=http://127.0.0.1:4411 node server.mjs
//   node ../../check.mjs http://localhost:3000/signin/xcmo http://localhost:3000/me http://localhost:3000/signin/xcmo/logout
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { decide, Signin, SigninError } from '../../node/xcmo-signin.mjs'

const PORT = Number(process.env.PORT || 3000)
const SITE = `http://localhost:${PORT}`
const xcmo = new Signin({ client_id: 'example', redirect_uri: `${SITE}/signin/xcmo/callback` })

const users = new Map() // email → { email, terms_at }
const ties = new Map() // xcmo's sub → email
const sessions = new Map() // session id → { email, sub: when they came through xcmo, waiting: { sub, email, next } not tied to an account yet }
const mailed = new Map() // code → email

const cookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${SITE.startsWith('https:') ? '; Secure' : ''}`
const session = (data) => { const id = randomUUID(); sessions.set(id, data); return cookie('session', id, 86400) } // a new id each time
const page = (title, body = '') => ({ type: 'text/html; charset=utf-8', body: `<!doctype html><title>${title}</title><h1>${title}</h1>${body}` })
const LOGIN = '<form method="post" action="/login"><input name="email" type="email" required> <button>Email me a link</button></form>'

const routes = {
  'GET /': ({ me }) => (me?.email
    ? page(`Hello, ${escape(me.email)}`, '<form method="post" action="/disconnect"><button>Disconnect xcmo</button></form>')
    : page('Example', `<p><a href="/signin/xcmo">Continue with xcmo</a></p>${LOGIN}`)),
  'GET /me': ({ me }) => (me?.email ? { json: { email: me.email } } : { status: 401, json: {} }),

  // ---- sign in with xcmo ----
  'GET /signin/xcmo': async ({ query }) => {
    const { url, saved } = await xcmo.start(query)
    return { to: url, cookies: [cookie('xcmo_signin', saved, 900)] }
  },
  'GET /signin/xcmo/callback': async ({ query, cookies, me }) => {
    const { sub, email, terms_at, agreed, next } = await xcmo.finish(query, cookies.xcmo_signin)
    const done = cookie('xcmo_signin', '', 0)
    const what = decide({ bound: ties.has(sub), email_taken: users.has(email.toLowerCase()) })
    if (what === 'own-login-first' && me?.email === email.toLowerCase()) { // signed in to that account already: a click is enough
      me.waiting = { sub, email, next }
      return { ...page('Connect xcmo to this account?', '<form method="post" action="/signin/xcmo/connect"><button>Connect</button></form>'), cookies: [done] }
    }
    if (what === 'own-login-first') {
      return { ...page('You already have an account here', `<p>Sign in to it once, and xcmo is connected.</p>${LOGIN}`), cookies: [done, session({ waiting: { sub, email, next } })] }
    }
    if (what === 'create' && !agreed) {
      const ask = `<form method="post" action="/signin/xcmo/open"><p>For ${escape(email)}. By opening it you agree to our terms.</p><button>Open it</button></form>`
      return { ...page('Open an account?', ask), cookies: [done, session({ waiting: { sub, email, next } })] }
    }
    if (what === 'create') open(sub, email, terms_at)
    return { to: next, cookies: [done, session({ email: ties.get(sub), sub })] }
  },
  'POST /signin/xcmo/open': ({ me }) => { // the button on "Open an account?"
    const { sub, email, next } = me?.waiting ?? {}
    if (!sub || ties.has(sub) || users.has(email.toLowerCase())) return { to: '/signin/xcmo' }
    open(sub, email, Math.floor(Date.now() / 1000))
    return { to: next, cookies: [session({ email: ties.get(sub), sub })] }
  },
  'POST /signin/xcmo/connect': ({ me }) => { // the button on "Connect xcmo to this account?"
    const { sub, email, next } = me?.waiting ?? {}
    if (!sub || email.toLowerCase() !== me.email) return { to: '/signin/xcmo' }
    ties.set(sub, me.email)
    delete me.waiting
    return { to: next }
  },
  'POST /signin/xcmo/logout': async ({ body }) => {
    disconnect(await xcmo.disconnect(body))
    return { json: {} }
  },
  'POST /disconnect': ({ me }) => { // the same thing, from your own settings page
    for (const [sub, email] of ties) if (email === me?.email) disconnect(sub)
    return { to: '/' }
  },

  // ---- our own login: a link by email, printed here ----
  'POST /login': ({ body }) => {
    const code = randomUUID()
    mailed.set(code, new URLSearchParams(body).get('email').toLowerCase())
    console.log(`Mail: ${SITE}/login?code=${code}`)
    return page('Check your mail')
  },
  'GET /login': ({ query, me }) => {
    const code = new URLSearchParams(query).get('code')
    const email = mailed.get(code)
    if (!mailed.delete(code)) return { status: 400, ...page('This link was used before') }
    if (!users.has(email)) users.set(email, { email })
    const same = me?.waiting?.email.toLowerCase() === email // the same address, so the same person
    if (same) ties.set(me.waiting.sub, email)
    return { to: same ? me.waiting.next : '/', cookies: [session({ email })] }
  },
}

function open(sub, email, terms_at) {
  users.set(email.toLowerCase(), { email, terms_at })
  ties.set(sub, email.toLowerCase())
}

/** Forget the tie and end the sessions that came from it. Keys given to a command line go here too. */
function disconnect(sub) {
  ties.delete(sub)
  for (const [id, one] of sessions) if ([one.sub, one.waiting?.sub].includes(sub)) sessions.delete(id)
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`)

createServer(async (req, res) => {
  const [path, query = ''] = req.url.split(/\?(.*)/s)
  let body = ''
  for await (const piece of req) body += piece
  const cookies = Object.fromEntries((req.headers.cookie ?? '').split('; ').map((pair) => pair.split(/=(.*)/s)))
  let answer
  try {
    answer = await (routes[`${req.method} ${path}`] ?? (() => ({ status: 404, ...page('Not here') })))({ query, body, cookies, me: sessions.get(cookies.session) })
  } catch (error) {
    const known = error instanceof SigninError
    console.log(known ? `xcmo sign-in: ${error.message}` : error)
    if (error.code === 'access_denied') answer = { to: '/' } // they pressed Cancel at xcmo: back to the login page
    else answer = { status: known ? (error.code === 'unreachable' ? 503 : 400) : 500, ...page('That did not work', '<p><a href="/signin/xcmo">Try again</a></p>') }
  }
  const headers = { 'content-type': answer.json ? 'application/json' : answer.type ?? 'text/plain', 'cache-control': 'no-store', 'set-cookie': answer.cookies ?? [] }
  if (answer.to) res.writeHead(302, { ...headers, location: answer.to }).end()
  else res.writeHead(answer.status ?? 200, headers).end(answer.json ? JSON.stringify(answer.json) : answer.body)
}).listen(PORT, 'localhost', () => console.log(`Open ${SITE}`))
