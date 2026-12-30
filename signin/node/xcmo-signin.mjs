// Sign in with xcmo, for your site. One file, no dependencies, Node 20 or later. MIT license.
// How to use it: README.md, one folder up. The same thing in Python: ../python/xcmo_signin.py.
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'

const ISSUER = 'https://xcmo.ai'
const LOGOUT = 'http://schemas.openid.net/event/backchannel-logout'
const CLOCKS = 60 // seconds your clock and ours may differ by
const KEEP = 300 // seconds our addresses and keys are kept before they are read again
const AGAIN = 10 // seconds between two early reads, when a token names a key we have not seen
const AGREED = 86_400 // seconds; somebody who agreed to your terms at xcmo longer ago is asked again before an account is opened
const NEXT_MAX = 2000 // characters, once encoded; a longer return address would not fit in a cookie

/** Something about this sign-in is not right, so nobody may be signed in by it.
 * `code` is 'refused' (did not pass a check), 'unreachable' (no answer from xcmo), or the OAuth error xcmo sent, such as 'access_denied'. */
export class SigninError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SigninError'
    this.code = code
  }
}

/** Who is this? Pass what your own database says.
 * bound: this `sub` is already tied to an account. email_taken: some account already uses this email. */
export function decide({ bound, email_taken }) {
  if (bound) return 'sign-in'
  return email_taken ? 'own-login-first' : 'create'
}

export class Signin {
  #documents = new Map()
  #early = -Infinity

  /** client_id: we give you this. redirect_uri: your callback address, exactly as registered.
   * client_secret: only if you registered one. site: where people may be sent back to; the origin of redirect_uri unless you say so.
   * issuer: for tests only, or set XCMO_ISSUER. */
  constructor({ client_id, redirect_uri, client_secret, site, issuer }) {
    if (!client_id || !redirect_uri) throw new TypeError('client_id and redirect_uri are needed')
    this.client_id = client_id
    this.redirect_uri = redirect_uri
    this.client_secret = client_secret
    this.site = new URL(site ?? redirect_uri).origin
    this.issuer = issuer || process.env.XCMO_ISSUER || ISSUER
    if (this.issuer !== ISSUER && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(this.issuer))
      throw new TypeError(`issuer is ${ISSUER}; for tests it can be a port on this computer, like http://127.0.0.1:4411`)
  }

  /** Your start link. `query` is what came after the "?". Send the browser to `url`,
   * and keep `saved` for the callback in an HttpOnly cookie or in the session. */
  async start(query) {
    const asked = new URLSearchParams(query)
    if ((asked.get('iss') ?? this.issuer) !== this.issuer) throw refused('the start link names another issuer')
    const [state, nonce, verifier] = [random(), random(), random()]
    const url = new URL((await this.#discovery()).authorization_endpoint)
    const send = {
      response_type: 'code', client_id: this.client_id, redirect_uri: this.redirect_uri, scope: 'openid email', state, nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    }
    for (const [name, value] of Object.entries(send)) url.searchParams.set(name, value)
    const saved = { state, nonce, verifier, next: this.#own(asked.get('target_link_uri')) }
    return { url: url.href, saved: Buffer.from(JSON.stringify(saved)).toString('base64url') }
  }

  /** Your callback. `query` is what came after the "?", `saved` is what start() gave you. Clear `saved` once this returns.
   * Gives { sub, email, terms_at, agreed, next }, or throws a SigninError. terms_at: when they agreed to your terms at xcmo, in
   * seconds, for your records; it only comes the first time. agreed: that was within a day, so an account may be opened without
   * another page. next: where to send them. */
  async finish(query, saved) {
    const came = new URLSearchParams(query)
    const mine = json(saved)
    if (typeof mine?.state !== 'string' || came.get('state') !== mine.state) throw refused('this browser did not start this sign-in (state)')
    if (came.get('iss') !== this.issuer) throw refused('the answer is not from xcmo (iss)')
    if (came.has('error')) throw new SigninError(came.get('error'), came.get('error_description') || `xcmo answered ${came.get('error')}`)
    const form = {
      grant_type: 'authorization_code', code: came.get('code') ?? '', redirect_uri: this.redirect_uri,
      client_id: this.client_id, code_verifier: mine.verifier ?? '',
    }
    if (this.client_secret) form.client_secret = this.client_secret
    const answer = await ask((await this.#discovery()).token_endpoint, { method: 'POST', body: new URLSearchParams(form) })
    const claims = await this.#claims(answer.id_token)
    if (typeof claims.nonce !== 'string' || claims.nonce !== mine.nonce) throw refused('the token is for another sign-in (nonce)')
    if (typeof claims.email !== 'string' || claims.email_verified !== true) throw refused('the token has no verified email')
    const terms_at = typeof claims.terms_at === 'number' ? claims.terms_at : null
    const agreed = terms_at !== null && Date.now() / 1000 - terms_at < AGREED
    return { sub: claims.sub, email: claims.email, terms_at, agreed, next: this.#own(mine.next) }
  }

  /** Your logout address. `body` is the form xcmo posted. Gives the `sub` that disconnected, or throws a SigninError.
   * Answer 200 when it is done, 400 to 'refused', 503 to 'unreachable': then it is sent again. */
  async disconnect(body) {
    const claims = await this.#claims(new URLSearchParams(body).get('logout_token'), 'logout+jwt')
    const event = claims.events?.[LOGOUT]
    if (event === null || typeof event !== 'object' || 'nonce' in claims) throw refused('this is not a disconnect notice')
    return claims.sub
  }

  /** A token's claims, once its signature, issuer, audience and time are right. */
  async #claims(token, typ = 'JWT') {
    const parts = typeof token === 'string' ? token.split('.') : []
    const header = json(parts[0])
    if (parts.length !== 3 || header?.alg !== 'RS256') throw refused('the token is not signed the way xcmo signs (RS256)')
    if (header.typ !== typ) throw refused('this is another kind of token (typ)')
    const key = await this.#key(header.kid)
    if (!key || !verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) throw refused('the signature is not from xcmo')
    const claims = json(parts[1])
    const now = Date.now() / 1000
    if (claims?.iss !== this.issuer) throw refused('the token is from another issuer (iss)')
    if (claims.aud !== this.client_id && !(Array.isArray(claims.aud) && claims.aud.length === 1 && claims.aud[0] === this.client_id)) throw refused('the token is for another site (aud)')
    if (!(typeof claims.exp === 'number' && claims.exp + CLOCKS > now)) throw refused('the token has expired (exp)')
    if (!(typeof claims.iat === 'number' && claims.iat - CLOCKS < now)) throw refused('the token is from the future (iat)')
    if (typeof claims.sub !== 'string' || !claims.sub) throw refused('the token names nobody (sub)')
    return claims
  }

  /** xcmo's public key with this id. One we have not seen may be new, so the list is read once more, at most every AGAIN seconds. */
  async #key(kid) {
    const { jwks_uri } = await this.#discovery()
    const find = async (keep) => (await this.#read(jwks_uri, keep)).keys?.find((k) => k.kid === kid && k.kty === 'RSA')
    let jwk = await find(KEEP)
    if (!jwk && seconds() - this.#early >= AGAIN) {
      this.#early = seconds()
      jwk = await find(0)
    }
    return jwk && createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' })
  }

  async #discovery() {
    const found = await this.#read(`${this.issuer}/.well-known/openid-configuration`, KEEP)
    if (found.issuer !== this.issuer) throw refused('the discovery document is for another issuer')
    return found
  }

  async #read(url, keep) {
    const had = this.#documents.get(url)
    if (had && seconds() - had.at < keep) return had.body
    const body = await ask(url)
    this.#documents.set(url, { at: seconds(), body })
    return body
  }

  /** `target` if it is a page on your own site, your home page if it is anything else. */
  #own(target) {
    const home = `${this.site}/`
    if (typeof target !== 'string' || /[\\\s\x00-\x1f\x7f]/.test(target)) return home
    try {
      const url = new URL(target, home)
      return url.origin === this.site && !url.username && !url.password && url.href.length <= NEXT_MAX ? url.href : home
    } catch {
      return home
    }
  }
}

const random = () => randomBytes(32).toString('base64url')
const refused = (why) => new SigninError('refused', why)
const seconds = () => performance.now() / 1000

function json(part) {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString())
    return value !== null && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

async function ask(url, options) {
  let status, body
  try {
    const res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) })
    status = res.status
    body = await res.json()
  } catch {
    throw new SigninError('unreachable', `no usable answer from ${url}`)
  }
  if (status === 200 && body !== null && typeof body === 'object') return body
  throw new SigninError(typeof body?.error === 'string' ? body.error : 'unreachable', `${url} answered ${status} ${body?.error_description ?? ''}`.trim())
}
