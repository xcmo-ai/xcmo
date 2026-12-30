"""Sign in with xcmo, for your site. One file, standard library only, Python 3.10 or later. MIT license.

How to use it: README.md, one folder up. The same thing in Node: ../node/xcmo-signin.mjs.
The calls block while they talk to xcmo: in an async framework, run them in a thread.
"""
import base64
import binascii
import hashlib
import hmac
import http.client
import json
import os
import re
import secrets
import time
import urllib.error
import urllib.request
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlsplit

ISSUER = "https://xcmo.ai"
LOGOUT = "http://schemas.openid.net/event/backchannel-logout"
CLOCKS = 60  # seconds your clock and ours may differ by
KEEP = 300  # seconds our addresses and keys are kept before they are read again
AGAIN = 10  # seconds between two early reads, when a token names a key we have not seen
AGREED = 86400  # seconds; somebody who agreed to your terms at xcmo longer ago is asked again before an account is opened
NEXT_MAX = 2000  # characters, once encoded; a longer return address would not fit in a cookie
SHA256 = bytes.fromhex("3031300d060960864801650304020105000420")  # what comes before a SHA-256 hash inside an RSA signature


class SigninError(Exception):
    """Something about this sign-in is not right, so nobody may be signed in by it.

    `code` is 'refused' (did not pass a check), 'unreachable' (no answer from xcmo), or the OAuth error xcmo sent,
    such as 'access_denied'.
    """

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def decide(*, bound, email_taken):
    """Who is this? Pass what your own database says.

    bound: this `sub` is already tied to an account. email_taken: some account already uses this email.
    """
    if bound:
        return "sign-in"
    return "own-login-first" if email_taken else "create"


class Signin:
    def __init__(self, *, client_id, redirect_uri, client_secret=None, site=None, issuer=None):
        """client_id: we give you this. redirect_uri: your callback address, exactly as registered.
        client_secret: only if you registered one. site: where people may be sent back to; the origin of redirect_uri
        unless you say so. issuer: for tests only, or set XCMO_ISSUER.
        """
        if not client_id or not redirect_uri:
            raise TypeError("client_id and redirect_uri are needed")
        self.client_id = client_id
        self.redirect_uri = redirect_uri
        self.client_secret = client_secret
        home = urlsplit(site or redirect_uri)
        self.site = f"{home.scheme}://{home.netloc}".lower()
        self.issuer = issuer or os.environ.get("XCMO_ISSUER") or ISSUER
        local = re.fullmatch(r"http://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?", self.issuer)
        if self.issuer != ISSUER and not local:
            raise TypeError(f"issuer is {ISSUER}; for tests it can be a port on this computer, like http://127.0.0.1:4411")
        self._http = urllib.request.build_opener(_NoRedirects, *([urllib.request.ProxyHandler({})] if local else []))
        self._documents = {}
        self._early = float("-inf")

    def start(self, query=""):
        """Your start link. `query` is what came after the "?". Send the browser to `url`,
        and keep `saved` for the callback in an HttpOnly cookie or in the session.
        """
        asked = _params(query)
        if asked.get("iss", self.issuer) != self.issuer:
            raise _refused("the start link names another issuer")
        state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
        send = {
            "response_type": "code", "client_id": self.client_id, "redirect_uri": self.redirect_uri, "scope": "openid email",
            "state": state, "nonce": nonce, "code_challenge": _b64(hashlib.sha256(verifier.encode()).digest()), "code_challenge_method": "S256",
        }
        saved = {"state": state, "nonce": nonce, "verifier": verifier, "next": self._own(asked.get("target_link_uri"))}
        return {"url": f"{self._discovery()['authorization_endpoint']}?{urlencode(send)}", "saved": _b64(json.dumps(saved).encode())}

    def finish(self, query, saved):
        """Your callback. `query` is what came after the "?", `saved` is what start() gave you. Clear `saved` once this returns.

        Gives {sub, email, terms_at, agreed, next}, or raises a SigninError. terms_at: when they agreed to your terms at xcmo,
        in seconds, for your records; it only comes the first time. agreed: that was within a day, so an account may be opened
        without another page. next: where to send them.
        """
        came, mine = _params(query), _json(saved)
        if not mine or not isinstance(mine.get("state"), str) or came.get("state") != mine["state"]:
            raise _refused("this browser did not start this sign-in (state)")
        if came.get("iss") != self.issuer:
            raise _refused("the answer is not from xcmo (iss)")
        if "error" in came:
            raise SigninError(came["error"], came.get("error_description") or f"xcmo answered {came['error']}")
        form = {
            "grant_type": "authorization_code", "code": came.get("code", ""), "redirect_uri": self.redirect_uri,
            "client_id": self.client_id, "code_verifier": mine.get("verifier", ""),
        }
        if self.client_secret:
            form["client_secret"] = self.client_secret
        answer = self._ask(self._discovery()["token_endpoint"], urlencode(form).encode())
        claims = self._claims(answer.get("id_token"))
        if not isinstance(claims.get("nonce"), str) or claims["nonce"] != mine.get("nonce"):
            raise _refused("the token is for another sign-in (nonce)")
        if not isinstance(claims.get("email"), str) or claims.get("email_verified") is not True:
            raise _refused("the token has no verified email")
        terms_at = claims["terms_at"] if _number(claims.get("terms_at")) else None
        agreed = terms_at is not None and time.time() - terms_at < AGREED
        return {"sub": claims["sub"], "email": claims["email"], "terms_at": terms_at, "agreed": agreed, "next": self._own(mine.get("next"))}

    def disconnect(self, body):
        """Your logout address. `body` is the form xcmo posted. Gives the `sub` that disconnected, or raises a SigninError.

        Answer 200 when it is done, 400 to 'refused', 503 to 'unreachable': then it is sent again.
        """
        claims = self._claims(_params(body).get("logout_token"), "logout+jwt")
        events = claims.get("events")
        if not isinstance(events, dict) or not isinstance(events.get(LOGOUT), dict) or "nonce" in claims:
            raise _refused("this is not a disconnect notice")
        return claims["sub"]

    def _claims(self, token, typ="JWT"):
        """A token's claims, once its signature, issuer, audience and time are right."""
        parts = token.split(".") if isinstance(token, str) else []
        header = _json(parts[0]) if len(parts) == 3 else None
        if not header or header.get("alg") != "RS256":
            raise _refused("the token is not signed the way xcmo signs (RS256)")
        if header.get("typ") != typ:
            raise _refused("this is another kind of token (typ)")
        key, signature = self._key(header.get("kid")), _bytes(parts[2])
        if not key or not signature or not _signed(key, f"{parts[0]}.{parts[1]}".encode(), signature):
            raise _refused("the signature is not from xcmo")
        claims, now = _json(parts[1]) or {}, time.time()
        if claims.get("iss") != self.issuer:
            raise _refused("the token is from another issuer (iss)")
        if claims.get("aud") not in (self.client_id, [self.client_id]):
            raise _refused("the token is for another site (aud)")
        if not (_number(claims.get("exp")) and claims["exp"] + CLOCKS > now):
            raise _refused("the token has expired (exp)")
        if not (_number(claims.get("iat")) and claims["iat"] - CLOCKS < now):
            raise _refused("the token is from the future (iat)")
        if not isinstance(claims.get("sub"), str) or not claims["sub"]:
            raise _refused("the token names nobody (sub)")
        return claims

    def _key(self, kid):
        """xcmo's public key with this id. One we have not seen may be new, so the list is read once more, at most every AGAIN seconds."""
        url = self._discovery()["jwks_uri"]

        def find(keep):
            return next((k for k in self._read(url, keep).get("keys", []) if k.get("kid") == kid and k.get("kty") == "RSA"), None)

        key = find(KEEP)
        if not key and time.monotonic() - self._early >= AGAIN:
            self._early = time.monotonic()
            key = find(0)
        return key

    def _discovery(self):
        found = self._read(f"{self.issuer}/.well-known/openid-configuration", KEEP)
        if found.get("issuer") != self.issuer:
            raise _refused("the discovery document is for another issuer")
        return found

    def _read(self, url, keep):
        had = self._documents.get(url)
        if had and time.monotonic() - had[0] < keep:
            return had[1]
        body = self._ask(url)
        self._documents[url] = (time.monotonic(), body)
        return body

    def _own(self, target):
        """`target` if it is a page on your own site, your home page if it is anything else."""
        home = f"{self.site}/"
        if not isinstance(target, str) or re.search(r"[\\\s\x00-\x1f\x7f]", target):
            return home
        try:
            url = urljoin(home, target)
            to = urlsplit(url)
            url = quote(url, safe="%/:?#[]@!$&'()*+,;=~")
        except ValueError:
            return home
        return url if f"{to.scheme}://{to.netloc}".lower() == self.site and len(url) <= NEXT_MAX else home

    def _ask(self, url, body=None):
        request = urllib.request.Request(url, data=body, headers={"Accept": "application/json", "User-Agent": "xcmo-signin"})
        try:
            try:
                answer = self._http.open(request, timeout=10)
            except urllib.error.HTTPError as error:  # an answer all the same, with xcmo's reason in it
                answer = error
            with answer:
                status, text = answer.status, answer.read()
        except (OSError, http.client.HTTPException):
            raise SigninError("unreachable", f"no usable answer from {url}") from None
        try:
            found = json.loads(text)
        except ValueError:
            found = None
        if status == 200 and isinstance(found, dict):
            return found
        said = found if isinstance(found, dict) else {}
        code = said.get("error")
        raise SigninError(code if isinstance(code, str) else "unreachable", f"{url} answered {status} {said.get('error_description', '')}".strip())


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def _signed(key, data, signature):
    """RSASSA-PKCS1-v1_5 with SHA-256. The whole block is compared, padding and all: looking only for the hash at the end can be fooled."""
    n, e = (int.from_bytes(_bytes(key[name]), "big") for name in ("n", "e"))
    size, number = (n.bit_length() + 7) // 8, int.from_bytes(signature, "big")
    if len(signature) != size or number >= n:
        return False
    end = b"\x00" + SHA256 + hashlib.sha256(data).digest()
    return hmac.compare_digest(pow(number, e, n).to_bytes(size, "big"), b"\x00\x01" + b"\xff" * (size - 2 - len(end)) + end)


def _refused(why):
    return SigninError("refused", why)


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _params(given):
    """A query string, a posted form, or what your framework already made of either: name to first value."""
    if isinstance(given, bytes):
        given = given.decode("utf-8", "replace")
    if isinstance(given, str):
        return {name: values[0] for name, values in parse_qs(given.removeprefix("?"), keep_blank_values=True).items()}
    return {name: values[0] if isinstance(values, (list, tuple)) else values for name, values in dict(given or {}).items()}


def _b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _bytes(part):
    try:
        return base64.b64decode(part + "=" * (-len(part) % 4), altchars=b"-_", validate=True)
    except (binascii.Error, ValueError):
        return b""


def _json(part):
    try:
        value = json.loads(_bytes(part)) if isinstance(part, str) else None
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None
