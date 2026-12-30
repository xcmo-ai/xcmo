# Sign in with xcmo

People who use [xcmo](https://xcmo.ai) can open your tool and already be signed in. The first visit opens an account with you; after that there is nothing left to do. No password, no key to paste.

It is plain OpenID Connect, like "Sign in with Google", so any OIDC library will do. If you have none, copy one file from here.

| | |
|---|---|
| [node/xcmo-signin.mjs](node/xcmo-signin.mjs) | Node 20 or later, no dependencies |
| [python/xcmo_signin.py](python/xcmo_signin.py) | Python 3.10 or later, standard library only |
| [check.mjs](check.mjs) | plays xcmo on your computer and tries to fool your site |
| [examples/](examples) | a small working site in each |

The accounts are yours. They are opened on your site under your terms, and xcmo never sees the keys you give out.

[中文](README.zh.md)

## Five steps

**1. Set it up.** We give you the `client_id`; until then any name works with the check.

```js
import { decide, Signin } from './xcmo-signin.mjs'

const xcmo = new Signin({ client_id: 'your-tool', redirect_uri: 'https://example.com/signin/xcmo/callback' })
```

**2. Add a start link.** xcmo opens it as `/signin/xcmo?iss=https://xcmo.ai&target_link_uri=https://example.com/some/page`. A button on your own login page can open it without the query.

```js
const { url, saved } = await xcmo.start(query) // query: what came after the "?"
// keep `saved` for 15 minutes in a cookie that is HttpOnly, Secure and SameSite=Lax, then redirect to `url`
```

**3. Add the callback.**

```js
const who = await xcmo.finish(query, saved) // { sub, email, terms_at, agreed, next }
```

It checks the state, the issuer, the signature, the audience, the time and the nonce. If one is off it throws a `SigninError`: sign nobody in, and offer the start link again. When its `code` is `access_denied`, they pressed Cancel, so just take them back to your login page. `terms_at` is when they accepted your terms, in seconds, for your records. It only comes the first time.

**4. Decide who it is** (next section), sign them in, and redirect to `who.next`. That is the page the link asked for, or your home page if the link pointed anywhere but your site.

**5. Run the check, then write to us.** Both are below.

In Python the names are the same: `xcmo.start(query)["url"]`, `xcmo.finish(query, saved)["sub"]`.

## Who is it?

```js
decide({ bound, email_taken }) // is this sub tied to an account? does any account use this email?
```

| It says | You do |
|---|---|
| `sign-in` | Sign them in to the account tied to this `sub`. |
| `create` | Open an account and keep the `sub` with it. If `who.agreed` is false, show your terms and a button first. |
| `own-login-first` | Do not sign them in. Ask them to sign in your usual way once. If that account has the same email, tie the `sub` to it. If they are signed in to it already, one click on your own “Connect” button is enough. |

Go by `sub`: it never changes, and an email can. Compare emails in lower case.

While you wait for that button or that sign-in, keep the `sub` and the email in a session on your server. In a cookie or a form, anybody could change them.

`agreed` means they accepted your terms at xcmo within the last 24 hours. We only say so the first time they come. Without your button after that, an account somebody deleted would come back by itself.

## Disconnecting

People can disconnect in your settings or in theirs at xcmo. Do the same either way: end the sessions that came from xcmo, revoke the keys given out after them, forget the `sub`. The account stays, and so do the keys they made themselves. Their next visit is then `own-login-first`, so nobody is connected again without knowing.

An account opened through xcmo has no password. Keep a way in by email, such as a login link or a password reset.

To hear about the ones made at xcmo, give us a logout address. We post a signed notice there.

```js
const sub = await xcmo.disconnect(body) // the form we posted
```

Answer 200 when it is done, also when there was nothing to do. On a `SigninError`, answer 400 if its `code` is `refused` and 503 if it is `unreachable`. After a 400 we stop; after a 503 we try again every ten minutes, for three days. Until you have taken it, that person can’t connect again.

## Command-line tools

Add `yourtool login --xcmo`:

1. Listen on `http://127.0.0.1` at any free port. Make a state and a PKCE verifier, and keep both.
2. Open your start link in the system browser. Its `target_link_uri` is your own authorization page, with the port, the state and the challenge (the verifier’s SHA-256) in the query.
3. The person arrives there signed in. Send a code and the state to the waiting port. The tool compares the state, then trades the code and the verifier for its key, the way your login works today.

Send that code to this computer only. The key should be able to do the work, not to pay or change settings.

## Check it

Start your site with `XCMO_ISSUER=http://127.0.0.1:4411` (with another library, set its issuer to that), then:

```
node check.mjs http://localhost:3000/signin/xcmo http://localhost:3000/me http://localhost:3000/signin/xcmo/logout
```

The first address is your start link, the last one your logout address, if you have one. The middle one tells the check who is signed in: it answers JSON with their email, `{"email": "…"}`, and without one when nobody is. A route that only exists in development is fine.

It signs in the way real people do, then with every kind of fake. What the real xcmo would not take, it does not take either. Each line says `ok` or `FAIL` and what to fix. It only calls addresses on your computer, and leaves a few `check-…` accounts in your development database.

## Get your client_id

Write to team@xcmo.ai with:

- the name of your tool, its home page, and what it is for in two or three words
- the callback address, the start link, and the logout address if you have one, all https
- links to your terms and your privacy policy
- if you want a client secret: make one of 32 random bytes, written as hex, and send us only the SHA-256 of that text. Give the secret itself to `new Signin` as `client_secret`

A person looks at it and answers with your `client_id`. If xcmo then shows a page saying the link is wrong, view its source: a comment names what is off, the `client_id` or the `redirect_uri`.

## With your own library

The issuer is `https://xcmo.ai`, and the rest is in its [discovery document](https://xcmo.ai/.well-known/openid-configuration). Code flow only, with PKCE (S256), `state` and `nonce`; scope `openid email`; tokens are RS256. `prompt` can be `none`, `login` or `consent`, and `response_mode` only `query`. With `prompt=none`, the answer is `login_required` or `consent_required` when they would have to do something. Most libraries leave the start link, the three cases above and disconnecting to you.

[MIT license](../LICENSE).
