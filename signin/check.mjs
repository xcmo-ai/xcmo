#!/usr/bin/env node
// Plays xcmo on this computer and signs in to your site: first the way real people do, then with every kind of fake.
//
//   node check.mjs <start link> <who am I> [<logout address>] [--port 4411]
//
//   start link      where a sign-in begins on your site, such as http://localhost:3000/signin/xcmo
//   who am I        an address that answers JSON with the "email" of whoever is signed in, and without one when nobody is
//   logout address  where you take disconnect notices, if you do
//
// Start your site with XCMO_ISSUER=http://127.0.0.1:4411. Only addresses on this computer are ever called.
// It leaves a few accounts called check-… in your development database.
// Exit code: 0 all passed, 1 something did not, 2 could not run. No dependencies, Node 20 or later. MIT license.
import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'

const LOGOUT = 'http://schemas.openid.net/event/backchannel-logout'
const LOCAL = ['localhost', '127.0.0.1', '[::1]']
const USAGE = 'node check.mjs <start link> <who am I> [<logout address>] [--port 4411]'
const KEYS_WAIT = [12, 20] // seconds: a careful library does not read our keys again right away

class CannotRun extends Error {}

const random = () => randomBytes(24).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000))
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const twice = (params) => [...new Set([...params.keys()].filter((name) => params.getAll(name).length > 1))]
const isLocal = (url) => /^https?:$/.test(url.protocol) && LOCAL.includes(url.hostname)

// ---- xcmo, as far as your site can tell ----

const newKey = (bits) => ({ kid: random(), ...generateKeyPairSync('rsa', { modulusLength: bits }) })
const jwk = ({ kid, publicKey }) => ({ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' })
const jwt = (key, claims, header = {}) => {
  const text = `${part({ alg: 'RS256', typ: 'JWT', kid: key.kid, ...header })}.${part(claims)}`
  return `${text}.${sign('sha256', Buffer.from(text), key.privateKey).toString('base64url')}`
}

const xcmo = {
  issuer: '', keys: [newKey(3072)], seen: new Set(), codes: new Map(), people: new Map(), complaint: '',

  get key() { return this.keys.at(-1) },

  /** A code for this person. `forge` may turn the token into something else. */
  code(asked, person, forge) {
    const code = random()
    this.codes.set(code, { asked, person, forge, used: false })
    return code
  },

  /** The real one sends terms_at the first time somebody comes, and not after that: null here. */
  claims: (client, { sub, email, terms_at = now() }) => ({
    iss: xcmo.issuer, sub, aud: client, iat: now(), exp: now() + 300, auth_time: now(), email, email_verified: true, ...(terms_at && { terms_at }),
  }),

  notice: (client, sub) => ({
    iss: xcmo.issuer, aud: client, iat: now(), exp: now() + 120, jti: random(), sub, events: { [LOGOUT]: {} },
  }),

  /** What the real one would not take in what the site asks for, or '' when it would. */
  wrong(asked) {
    const get = (name) => asked.get(name) || '' // one without a value is one not given
    const words = (name) => [...new Set(get(name).split(' ').filter(Boolean))]
    const bad = (text, most) => !text || text.length > most || /\p{Cc}/u.test(text)
    const [scope, prompt] = [words('scope'), words('prompt')]
    const why = [
      get('response_type') !== 'code' && 'response_type must be code',
      !get('client_id') && 'client_id is missing',
      !(scope.includes('openid') && scope.includes('email')) && 'scope must have openid and email',
      (bad(get('state'), 2000) || encodeURIComponent(get('state')).length > 3000) && 'state is needed, of at most 2,000 characters (3,000 once encoded)',
      bad(get('nonce'), 512) && 'nonce is needed, of at most 512 characters',
      !(/^[\w-]{43}$/.test(get('code_challenge')) && get('code_challenge_method') === 'S256') && 'PKCE is needed: a code_challenge, with code_challenge_method=S256',
      (prompt.some((p) => !['none', 'login', 'consent'].includes(p)) || (prompt.includes('none') && prompt.length > 1)) && 'prompt can be none, login or consent, nothing else',
      !['', 'query'].includes(get('response_mode')) && 'response_mode can be query, nothing else',
      (get('request') || get('request_uri')) && 'request and request_uri are not supported',
      get('max_age') && !/^\d{1,9}$/.test(get('max_age')) && 'max_age must be a number of seconds',
      ...twice(asked).map((name) => `${name} is there twice`),
    ].filter(Boolean)
    return why.length ? `xcmo would not take this: ${why.join('; ')}.` : ''
  },

  token(form, basic, type = '') {
    const no = (error, why) => { this.complaint = why; return [400, { error, error_description: why }] }
    if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(type)) return no('invalid_request', 'it is not a form')
    if (twice(form).length) return no('invalid_request', `${twice(form)} is there twice`)
    const entry = this.codes.get(form.get('code'))
    if (form.get('grant_type') !== 'authorization_code') return no('unsupported_grant_type', 'grant_type is not authorization_code')
    if (!/^[\w.~-]{43,128}$/.test(form.get('code_verifier') ?? '')) return no('invalid_request', 'code_verifier is not 43 to 128 letters, digits, "-", ".", "_" and "~"')
    if (!entry || entry.used) return no('invalid_grant', 'the code is not known, or was used before')
    entry.used = true
    const { asked, person, forge } = entry
    const ids = [form.get('client_id'), basic].filter(Boolean)
    if (!ids.length || ids.some((id) => id !== asked.get('client_id'))) return no('invalid_client', 'client_id is not the one the sign-in began with')
    if (basic && form.get('client_secret')) return no('invalid_client', 'the client secret is in the header and in the form')
    if (form.get('redirect_uri') !== asked.get('redirect_uri')) return no('invalid_grant', 'redirect_uri is not the one the sign-in began with')
    const made = createHash('sha256').update(form.get('code_verifier')).digest('base64url')
    if (made !== asked.get('code_challenge')) return no('invalid_grant', 'code_verifier does not fit the code_challenge')
    const claims = { ...this.claims(asked.get('client_id'), person), nonce: asked.get('nonce') }
    const access_token = random()
    this.people.set(access_token, { sub: person.sub, email: person.email, email_verified: true })
    return [200, { access_token, token_type: 'Bearer', expires_in: 300, scope: 'openid email', id_token: forge ? forge(claims) : jwt(this.key, claims) }]
  },

  answer(path, body, { authorization = '', 'content-type': type } = {}) {
    const at = (p) => this.issuer + p
    if (path === '/.well-known/openid-configuration') {
      return [200, {
        issuer: this.issuer, authorization_endpoint: at('/oauth/authorize'), token_endpoint: at('/oauth/token'), userinfo_endpoint: at('/oauth/userinfo'),
        jwks_uri: at('/oauth/jwks'), response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code'], subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'], scopes_supported: ['openid', 'email'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        claims_supported: ['iss', 'sub', 'aud', 'iat', 'exp', 'auth_time', 'nonce', 'email', 'email_verified', 'terms_at'],
        authorization_response_iss_parameter_supported: true, backchannel_logout_supported: true, backchannel_logout_session_supported: false,
      }]
    }
    if (path === '/oauth/jwks') {
      for (const { kid } of this.keys) this.seen.add(kid)
      return [200, { keys: this.keys.map(jwk) }]
    }
    if (path === '/oauth/token') {
      const [id] = /^basic /i.test(authorization) ? Buffer.from(authorization.slice(6), 'base64').toString().split(':') : []
      return this.token(new URLSearchParams(body), id && decodeURIComponent(id), type)
    }
    if (path === '/oauth/userinfo') {
      const person = this.people.get(authorization.replace(/^bearer /i, ''))
      return person ? [200, person] : [401, { error: 'invalid_token' }]
    }
    return [404, { error: 'check.mjs is playing xcmo here, and only the check can sign in' }]
  },
}

function serve(port, answer) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const piece of req) body += piece
    const [status, json] = answer(new URL(req.url, 'http://x').pathname, body, req.headers)
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(json))
  })
  return new Promise((yes, no) => server.once('error', no).listen(port, '127.0.0.1', () => yes(server)))
}

// ---- a browser, as far as your site can tell ----

class Browser {
  #cookies = new Map()

  copy() {
    const other = new Browser()
    other.#cookies = new Map(this.#cookies)
    return other
  }

  /** `cross`: the click came from another site, so SameSite=Strict cookies stay home, as they would in a real browser. */
  async get(url, { accept = 'text/html', cross = false } = {}) {
    const mine = [...this.#cookies.values()].filter((c) => c.host === url.hostname && `${url.pathname}/`.startsWith(c.path) && !(cross && c.strict))
    const res = await fetch(url, {
      redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { accept, ...(mine.length && { cookie: mine.map((c) => `${c.name}=${c.value}`).join('; ') }) },
    })
    if (res.status === 429) throw new CannotRun(`${url.origin + url.pathname} answered 429, too many requests. Turn that limit off while the check runs.`)
    for (const line of res.headers.getSetCookie()) this.#keep(line, url)
    return res
  }

  #keep(line, url) {
    const [pair, ...rest] = line.split(';').map((s) => s.trim())
    const at = pair.indexOf('=')
    const has = Object.fromEntries(rest.map((s) => { const [k, ...v] = s.split('='); return [k.toLowerCase(), v.join('=')] }))
    const dir = has.path?.startsWith('/') ? has.path : url.pathname.slice(0, url.pathname.lastIndexOf('/')) || '/'
    const cookie = {
      name: pair.slice(0, at), value: pair.slice(at + 1), host: url.hostname, path: dir.endsWith('/') ? dir : `${dir}/`, strict: /^strict$/i.test(has.samesite ?? ''),
    }
    const gone = has['max-age'] !== undefined ? Number(has['max-age']) <= 0 : Date.parse(has.expires) <= Date.now()
    const id = [cookie.host, cookie.path, cookie.name].join(' ')
    if (gone) this.#cookies.delete(id)
    else this.#cookies.set(id, cookie)
  }

  /** Goes there and follows redirects on this computer. `trail` is every address the site sent it to; one elsewhere is written down, not called. */
  async go(url, options) {
    const trail = []
    for (let at = new URL(url), first = true; ; first = false) {
      const res = await this.get(at, first ? options : {})
      const to = res.headers.get('location')
      await res.arrayBuffer()
      const next = to && res.status >= 300 && res.status < 400 && URL.canParse(to, at) ? new URL(to, at) : null
      if (!next) return { status: res.status, at, trail }
      trail.push(next)
      if (!isLocal(next) || next.origin === xcmo.issuer) return { status: res.status, at: next, trail }
      if (trail.length > 20) throw new Error(`${url} redirects forever`)
      at = next
    }
  }
}

// ---- the check ----

let values = {}, positionals = []
try {
  ({ values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '4411' } } }))
} catch { /* said below */ }
if (positionals.length < 2 || positionals.length > 3) {
  console.error(`${USAGE}\nWhat each one is: see the top of this file, or README.md.`)
  process.exit(2)
}
for (const address of positionals) {
  if (URL.canParse(address) && isLocal(new URL(address))) continue
  console.error(`${address} is not on this computer. The check creates accounts and sends fakes, so it only runs against ${LOCAL.join(', ')}.`)
  process.exit(2)
}
const [START, ME, NOTICES] = positionals
const LONG_AGO = now() - 30 * 86_400
const RUN = randomBytes(4).toString('hex')
const person = (name) => ({ sub: `check-${name}-${RUN}`, email: `check-${name}-${RUN}@example.com` })

let failed = 0, passed = 0
/** `test` gives nothing when all is well, or a sentence saying what is not. */
async function check(name, test, fix = '') {
  let why
  try { why = await test() } catch (error) {
    if (error instanceof CannotRun) throw error
    why = error.message + (error.cause?.code ? ` (${error.cause.code})` : '')
  }
  if (why) failed++
  else passed++
  console.log(`  ${why ? 'FAIL' : 'ok  '}  ${name}`)
  if (why) for (const line of [why, fix].filter(Boolean)) console.log(`        ${line}`)
  return !why
}

async function whoIs(browser) {
  const res = await browser.get(new URL(ME), { accept: 'application/json' })
  const text = await res.text()
  if (res.status >= 500) throw new Error(`${ME} answered ${res.status}`)
  const find = (v) => (v && typeof v === 'object' ? (typeof v.email === 'string' && v.email) || Object.values(v).map(find).find(Boolean) : null)
  try { return find(JSON.parse(text)) || null } catch { return null }
}

/** Opens the start link and stops at xcmo's door. Gives what the site asked xcmo for, or null when it did not go there. `iss: null` leaves it out. */
async function begin(browser, { target, iss = xcmo.issuer } = {}) {
  const url = new URL(START)
  if (iss !== null) url.searchParams.set('iss', iss)
  if (target !== undefined) url.searchParams.set('target_link_uri', target)
  const went = await browser.go(url, { cross: true })
  const door = went.at.origin === xcmo.issuer && went.at.pathname === '/oauth/authorize'
  return { ...went, asked: door ? went.at.searchParams : null }
}

const ended = ({ at, status }) => `The start link ended at ${at.origin + at.pathname} (${status}), not at xcmo.`

/** A whole sign-in. `forge` changes the token; `answer` changes what the browser brings back; `browser2` brings it back in another browser. */
async function signIn(who, { browser = new Browser(), target, forge, answer, browser2 = browser } = {}) {
  const begun = await begin(browser, { target })
  const { asked, trail } = begun
  const wrong = asked ? xcmo.wrong(asked) : ended(begun)
  if (wrong) throw new Error(wrong)
  xcmo.complaint = ''
  const back = new URL(asked.get('redirect_uri'))
  const params = { code: xcmo.code(asked, who, forge), state: asked.get('state'), iss: xcmo.issuer }
  for (const [name, value] of Object.entries({ ...params, ...answer?.(params) })) if (value !== undefined) back.searchParams.set(name, value)
  const before = browser2.copy()
  const went = await browser2.go(back, { cross: true })
  return { browser: browser2, before, back, status: went.status, at: went.at, trail: [...trail, ...went.trail], email: await whoIs(browser2) }
}

/** The same, once more after a while if the site is still using keys it read before ours were there. */
async function signInWithKey(who, options) {
  let last = await signIn(who, options)
  for (const seconds of KEYS_WAIT) {
    if (last.email || xcmo.complaint || xcmo.seen.has(xcmo.key.kid)) break
    console.log(`        (your site has not read the new key yet; trying again in ${seconds} seconds)`)
    await wait(seconds)
    last = await signIn(who, options)
  }
  return last
}

const kept = (who, email) => (email === who.email ? '' : `Signed in as ${email ?? 'nobody'}, not as ${who.email}.`)

/** A sign-in that has to come to nothing. */
const refused = (name, options, fix) => check(name, async () => {
  const { email, status } = await signIn(first, options)
  if (email) return `Your site signed ${email} in anyway.`
  return status >= 500 ? `Nobody was signed in, but your site answered ${status}.` : ''
}, fix)

const first = person('first')

async function main() {
  const taken = await check('The start link sends people to xcmo', async () => {
    const begun = await begin(new Browser())
    const { asked, at } = begun
    if (!asked) throw new CannotRun(`${at.hostname === 'xcmo.ai' ? 'Your site went to the real xcmo.' : ended(begun)} Start your site with XCMO_ISSUER=${xcmo.issuer}`)
    const back = asked.get('redirect_uri')
    if (!URL.canParse(back) || !isLocal(new URL(back))) throw new CannotRun(`Your site asked for people to come back to ${back}. For the check that has to be an address on this computer.`)
    return xcmo.wrong(asked)
  })
  if (!taken) throw new CannotRun('The rest only says something once xcmo takes what your site asks for.')

  await check('The start link works with nothing after it', async () => {
    const begun = await begin(new Browser(), { iss: null })
    return begun.asked ? xcmo.wrong(begun.asked) : ended(begun)
  }, 'A button on your own login page opens it without iss and target_link_uri.')
  await check('Every sign-in gets its own state, nonce and PKCE code', async () => {
    const [a, b] = [(await begin(new Browser())).asked, (await begin(new Browser())).asked]
    const same = ['state', 'nonce', 'code_challenge'].filter((name) => a.get(name) && a.get(name) === b.get(name))
    return same.length ? `The same twice: ${same.join(', ')}.` : ''
  })

  console.log('\nReal people')
  let landed
  const works = await check('Someone new gets an account and is signed in', async () => {
    const went = landed = await signInWithKey(first, { target: ME })
    if (went.email === first.email) return ''
    if (xcmo.complaint) return `xcmo refused your token request: ${xcmo.complaint}.`
    return `${kept(first, went.email)} The sign-in ended at ${went.at.origin + went.at.pathname} (${went.status}). They have just agreed to your terms at xcmo (terms_at), so open the account right away.`
  })
  if (!works) throw new CannotRun('The rest only says something once a real sign-in works.')

  await check('They land on the page the link named', () => (landed.trail.some((url) => url.href === new URL(ME).href) ? '' : `The link named ${ME}; they ended at ${landed.at.href}.`),
    'After the sign-in, send them to target_link_uri when it is a page of yours.')
  await check('Someone who came before is signed in again', async () => kept(first, (await signIn({ ...first, terms_at: null })).email),
    'Their sub is tied to an account, so sign them in to it. terms_at only comes the first time.')
  await check('An account is not opened on an old agreement', async () => {
    const { email } = await signIn({ ...person('late'), terms_at: LONG_AGO })
    return email && 'They agreed to your terms at xcmo a month ago, and an account was opened without asking.'
  }, 'When terms_at is more than 24 hours old, show a page with your terms and a button first.')
  await check('A deleted account does not come back by itself', async () => {
    const { email } = await signIn({ ...person('deleted'), terms_at: null })
    return email && 'They came without terms_at, as everybody does after the first time, and an account was opened without asking.'
  }, 'Without terms_at, show a page with your terms and a button first.')
  await check('An email that already has an account is not enough to get in', async () => {
    const { email } = await signIn({ ...person('stranger'), email: first.email })
    return email && `Someone else at xcmo with the same email was signed in as ${email}.`
  }, 'Let them sign in your own way first, then tie the two together.')
  await check('A new email at xcmo does not move them into another account', async () => {
    const [mover, owner] = [person('mover'), person('owner')]
    await signIn(mover)
    await signIn(owner)
    const { email } = await signIn({ ...mover, email: owner.email })
    return email === owner.email && `After taking over the address ${owner.email}, they were signed in as its owner.`
  }, 'Look people up by sub first. The email only matters when the sub is new.')
  await check('Changing your mind at xcmo is handled', async () => {
    const { email, status } = await signIn(first, { answer: () => ({ code: undefined, error: 'access_denied' }) })
    return email ? `Signed in as ${email}, though xcmo answered error=access_denied.` : status >= 500 && `Your site answered ${status}.`
  }, 'The callback can come with ?error=… in place of a code.')
  await check('A new signing key is picked up', async () => {
    xcmo.keys.push(newKey(3072))
    const why = kept(first, (await signInWithKey(first)).email)
    if (why) xcmo.keys.pop() // the rest goes on with the old one
    return why
  }, 'When a token names a kid you do not have, read the keys again.')

  console.log('\nFakes')
  await check('A start link that names another issuer is not followed', async () => {
    let called = 0
    const other = await serve(0, (path) => { called++; return xcmo.answer(path) })
    const iss = `http://127.0.0.1:${other.address().port}`
    const { trail } = await begin(new Browser(), { iss })
    other.close()
    other.closeAllConnections()
    return (called || trail.some((url) => url.origin === iss)) && 'Your site went to the issuer in the link.'
  }, 'The only iss to accept is https://xcmo.ai.')
  await check('A start link cannot send people off your site', async () => {
    const { protocol, host, hostname } = new URL(ME)
    const targets = [
      'https://evil.example/', '//evil.example/', '/\\evil.example/', `${protocol}//${hostname}.evil.example/`, `${protocol}//${host}@evil.example/`,
      `https://evil.example/?${protocol}//${host}/`, `https://evil.example\\@${host}/`, 'javascript:alert(1)',
    ]
    for (const target of targets) {
      const browser = new Browser()
      const { asked, trail } = await begin(browser, { target })
      if (asked) trail.push(...(await signIn(first, { browser, target })).trail)
      if (trail.some((url) => !/^https?:$/.test(url.protocol) || url.hostname.endsWith('evil.example'))) return `target_link_uri=${target} went through.`
    }
    return ''
  }, 'Parse target_link_uri and compare its whole origin with yours.')

  const state = 'Keep state with the browser that began the sign-in, and compare it.'
  await refused('An answer with another state', { answer: () => ({ state: random() }) }, state)
  await refused('An answer without a state', { answer: () => ({ state: undefined }) }, state)
  await refused('An answer in a browser that did not begin the sign-in', { browser2: new Browser() }, state)
  await refused('An answer from another issuer', { answer: () => ({ iss: 'https://evil.example' }) }, 'The callback comes with iss. Compare it with https://xcmo.ai.')
  await check('A code used twice', async () => {
    const { before, back } = await signIn(first)
    const { status } = await before.go(back, { cross: true })
    const email = await whoIs(before)
    return email ? `The second time signed ${email} in too.` : status >= 500 && `Your site answered ${status}.`
  }, 'When xcmo refuses the code, nobody is signed in.')

  const forged = (name, forge, fix) => refused(name, { forge }, fix)
  const thief = newKey(2048)
  const signature = 'Check the signature against xcmo’s keys (jwks_uri), and accept RS256 only.'
  await forged('A token for another sign-in (nonce)', (c) => jwt(xcmo.key, { ...c, nonce: random() }), 'Compare nonce with the one you sent.')
  await forged('A token without a nonce', ({ nonce, ...c }) => jwt(xcmo.key, c), 'Compare nonce with the one you sent, also when it is missing.')
  await forged('A token for another site (aud)', (c) => jwt(xcmo.key, { ...c, aud: 'another-site' }), 'Compare aud with your client_id.')
  await forged('A token from another issuer (iss)', (c) => jwt(xcmo.key, { ...c, iss: 'https://evil.example' }), 'Compare iss with https://xcmo.ai.')
  await forged('A token that has expired (exp)', (c) => jwt(xcmo.key, { ...c, iat: now() - 7200, exp: now() - 3600 }), 'Compare exp with the time.')
  await forged('A token with a wrong signature', (c) => {
    const [head, , tail] = jwt(xcmo.key, { ...c, email: 'x' }).split('.')
    return `${head}.${part(c)}.${tail}`
  }, signature)
  await forged('A token with no signature (alg none)', (c) => `${part({ alg: 'none', typ: 'JWT' })}.${part(c)}.`, signature)
  await forged('A token signed with our public key as a password (HS256)', (c) => {
    const text = `${part({ alg: 'HS256', typ: 'JWT', kid: xcmo.key.kid })}.${part(c)}`
    return `${text}.${createHmac('sha256', createPublicKey(xcmo.key.privateKey).export({ type: 'spki', format: 'pem' })).update(text).digest('base64url')}`
  }, signature)
  await forged('A token that brings its own key', (c) => jwt(thief, c, { jwk: jwk(thief) }), signature)

  const still = await check('After all that, real people still get in', async () => kept(first, (await signIn(first)).email),
    'If you lock an account after failed sign-ins, these fakes should not count against it.')
  if (!still) throw new CannotRun('The rest only says something while a real sign-in works.')

  console.log('\nDisconnecting')
  if (!NOTICES) {
    console.log('  skip  No logout address given')
    return
  }
  const client = (await begin(new Browser())).asked.get('client_id')
  const post = async (token) => (await fetch(NOTICES, { method: 'POST', body: new URLSearchParams({ logout_token: token }), redirect: 'manual', signal: AbortSignal.timeout(15_000) })).status
  const notice = (claims, key = xcmo.key, header = {}) => jwt(key, claims, { typ: 'logout+jwt', ...header })
  const [leaver, stayer] = [person('leaver'), person('stayer')]
  const heard = xcmo.notice(client, leaver.sub)
  const phone = (await signIn(leaver)).browser
  const laptop = (await signIn(leaver)).browser
  const other = (await signIn(stayer)).browser

  await check('A fake disconnect notice changes nothing', async () => {
    const real = xcmo.notice(client, leaver.sub)
    const fakes = {
      'one signed by somebody else': notice(real, thief, { kid: xcmo.key.kid }),
      'one without a signature': `${part({ alg: 'none', typ: 'logout+jwt' })}.${part(real)}.`,
      'one for another site (aud)': notice({ ...real, aud: 'another-site' }),
      'one from another issuer (iss)': notice({ ...real, iss: 'https://evil.example' }),
      'one that has expired (exp)': notice({ ...real, iat: now() - 7200, exp: now() - 3600 }),
      'an ID token': jwt(xcmo.key, { ...xcmo.claims(client, leaver), nonce: random() }),
    }
    for (const [what, token] of Object.entries(fakes)) {
      await post(token)
      if (!(await whoIs(phone))) return `Your site believed ${what}.`
    }
    return ''
  }, 'Check a logout_token like an ID token; it also has typ logout+jwt, events, and no nonce.')
  await check('A real one ends every session that came from xcmo', async () => {
    const status = await post(notice(heard))
    if (status !== 200 && status !== 204) return `Your site answered ${status}; xcmo expects 200.`
    return ((await whoIs(phone)) || (await whoIs(laptop))) && `${leaver.email} is still signed in.`
  }, 'End those sessions, revoke the keys given out after them, and forget the tie to this sub.')
  await check('Everybody else stays signed in', async () => kept(stayer, await whoIs(other)))
  await check('Nobody is connected again by themselves', async () => {
    const { email } = await signIn(leaver)
    return email && `They disconnected, and their next visit signed them in as ${email} without asking.`
  }, 'With the tie gone, their email has an account: they sign in your own way first.')
  await check('Hearing it again is fine', async () => {
    for (const claims of [heard, xcmo.notice(client, leaver.sub)]) {
      const status = await post(notice(claims))
      if (status !== 200 && status !== 204) return `Your site answered ${status} to a notice about somebody already disconnected.`
    }
    return ''
  }, 'A notice can come twice. There is nothing left to do, so answer 200.')
}

let server
try {
  server = await serve(Number(values.port), (...asked) => xcmo.answer(...asked)).catch((error) => { throw new CannotRun(`Port ${values.port} cannot be used (${error.code}). Try --port.`) })
  xcmo.issuer = `http://127.0.0.1:${values.port}`
  console.log(`Playing xcmo at ${xcmo.issuer}\n`)
  for (let left = 60; ; left--) {
    try { await (await new Browser().get(new URL(START))).arrayBuffer(); break } catch (error) {
      if (!left || error.cause?.code !== 'ECONNREFUSED') throw new CannotRun(`${START} does not answer (${error.cause?.code ?? error.message}).`)
      if (left === 60) console.log(`Waiting for ${START}. Start your site with XCMO_ISSUER=${xcmo.issuer}\n`)
      await wait(1)
    }
  }
  await main()
  console.log(`\n${failed ? `${failed} failed, ` : ''}${passed} passed`)
  process.exitCode = failed ? 1 : 0
} catch (error) {
  if (!(error instanceof CannotRun)) throw error
  console.error(`\n${error.message}`)
  process.exitCode = failed ? 1 : 2
}
server?.close()
server?.closeAllConnections()
