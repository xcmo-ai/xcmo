"""The smallest site with "Sign in with xcmo". Everything is kept in memory; yours would be in your database.

XCMO_ISSUER=http://127.0.0.1:4411 python3 server.py
node ../../check.mjs http://localhost:3000/signin/xcmo http://localhost:3000/me http://localhost:3000/signin/xcmo/logout
"""
import html
import json
import os
import secrets
import sys
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from xcmo_signin import Signin, SigninError, decide  # noqa: E402

PORT = int(os.environ.get("PORT") or 3000)
SITE = f"http://localhost:{PORT}"
xcmo = Signin(client_id="example", redirect_uri=f"{SITE}/signin/xcmo/callback")

users = {}  # email → {email, terms_at}
ties = {}  # xcmo's sub → email
sessions = {}  # session id → {email, sub: when they came through xcmo, waiting: what finish() gave, not tied to an account yet}
mailed = {}  # code → email

LOGIN = '<form method="post" action="/login"><input name="email" type="email" required> <button>Email me a link</button></form>'


def cookie(name, value, seconds):
    return f"{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{'; Secure' if SITE.startswith('https:') else ''}"


def session(**data):
    """A new id each time."""
    name = secrets.token_urlsafe(32)
    sessions[name] = data
    return cookie("session", name, 86400)


def page(title, body="", status=200, cookies=()):
    return {"status": status, "type": "text/html; charset=utf-8", "cookies": cookies, "body": f"<!doctype html><title>{title}</title><h1>{title}</h1>{body}"}


def to(address, *cookies):
    return {"status": 302, "to": address, "cookies": cookies}


def data(found, status=200):
    return {"status": status, "type": "application/json", "body": json.dumps(found)}


def home(ask):
    if ask.me.get("email"):
        return page(f"Hello, {html.escape(ask.me['email'])}", '<form method="post" action="/disconnect"><button>Disconnect xcmo</button></form>')
    return page("Example", f'<p><a href="/signin/xcmo">Continue with xcmo</a></p>{LOGIN}')


def who(ask):
    return data({"email": ask.me["email"]}) if ask.me.get("email") else data({}, 401)


# ---- sign in with xcmo ----

def start(ask):
    begun = xcmo.start(ask.query)
    return to(begun["url"], cookie("xcmo_signin", begun["saved"], 900))


def callback(ask):
    came = xcmo.finish(ask.query, ask.cookies.get("xcmo_signin"))
    sub, email, done = came["sub"], came["email"], cookie("xcmo_signin", "", 0)
    what = decide(bound=sub in ties, email_taken=email.lower() in users)
    if what == "own-login-first" and ask.me.get("email") == email.lower():  # signed in to that account already: a click is enough
        ask.me["waiting"] = came
        return page("Connect xcmo to this account?", '<form method="post" action="/signin/xcmo/connect"><button>Connect</button></form>', cookies=(done,))
    if what == "own-login-first":
        return page("You already have an account here", f"<p>Sign in to it once, and xcmo is connected.</p>{LOGIN}", cookies=(done, session(waiting=came)))
    if what == "create" and not came["agreed"]:
        ask_first = f'<form method="post" action="/signin/xcmo/open"><p>For {html.escape(email)}. By opening it you agree to our terms.</p><button>Open it</button></form>'
        return page("Open an account?", ask_first, cookies=(done, session(waiting=came)))
    if what == "create":
        open_account(sub, email, came["terms_at"])
    return to(came["next"], done, session(email=ties[sub], sub=sub))


def agree(ask):
    """The button on "Open an account?"."""
    waiting = ask.me.get("waiting")
    if not waiting or waiting["sub"] in ties or waiting["email"].lower() in users:
        return to("/signin/xcmo")
    open_account(waiting["sub"], waiting["email"], int(time.time()))
    return to(waiting["next"], session(email=ties[waiting["sub"]], sub=waiting["sub"]))


def connect(ask):
    """The button on "Connect xcmo to this account?"."""
    waiting = ask.me.get("waiting")
    if not waiting or waiting["email"].lower() != ask.me.get("email"):
        return to("/signin/xcmo")
    ties[waiting["sub"]] = ask.me["email"]
    del ask.me["waiting"]
    return to(waiting["next"])


def open_account(sub, email, terms_at):
    users[email.lower()] = {"email": email, "terms_at": terms_at}
    ties[sub] = email.lower()


def logout(ask):
    disconnect(xcmo.disconnect(ask.body))
    return data({})


def leave(ask):
    """The same thing, from your own settings page."""
    for sub in [sub for sub, email in ties.items() if email == ask.me.get("email")]:
        disconnect(sub)
    return to("/")


def disconnect(sub):
    """Forget the tie and end the sessions that came from it. Keys given to a command line go here too."""
    ties.pop(sub, None)
    for name in [name for name, one in list(sessions.items()) if sub in (one.get("sub"), one.get("waiting", {}).get("sub"))]:
        sessions.pop(name, None)


# ---- our own login: a link by email, printed here ----

def mail(ask):
    code = secrets.token_urlsafe(32)
    mailed[code] = parse_qs(ask.body)["email"][0].lower()
    print(f"Mail: {SITE}/login?code={code}", flush=True)
    return page("Check your mail")


def login(ask):
    email = mailed.pop(parse_qs(ask.query).get("code", [""])[0], None)
    if not email:
        return page("This link was used before", status=400)
    users.setdefault(email, {"email": email})
    waiting = ask.me.get("waiting")
    same = waiting and waiting["email"].lower() == email  # the same address, so the same person
    if same:
        ties[waiting["sub"]] = email
    return to(waiting["next"] if same else "/", session(email=email))


ROUTES = {
    "GET /": home, "GET /me": who, "GET /signin/xcmo": start, "GET /signin/xcmo/callback": callback, "POST /signin/xcmo/open": agree,
    "POST /signin/xcmo/connect": connect,
    "POST /signin/xcmo/logout": logout,
    "POST /disconnect": leave, "POST /login": mail, "GET /login": login,
}


class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        path, _, self.query = self.path.partition("?")
        self.body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        self.cookies = {name: one.value for name, one in SimpleCookie(self.headers.get("Cookie", "")).items()}
        self.me = sessions.get(self.cookies.get("session"), {})
        try:
            answer = ROUTES.get(f"{self.command} {path}", lambda ask: page("Not here", status=404))(self)
        except SigninError as error:
            print(f"xcmo sign-in: {error}", flush=True)
            answer = to("/") if error.code == "access_denied" else page("That did not work", '<p><a href="/signin/xcmo">Try again</a></p>', status=503 if error.code == "unreachable" else 400)
        self.send_response(answer["status"])
        self.send_header("Cache-Control", "no-store")
        for line in answer.get("cookies", ()):
            self.send_header("Set-Cookie", line)
        if "to" in answer:
            self.send_header("Location", answer["to"])
        body = answer.get("body", "").encode()
        self.send_header("Content-Type", answer.get("type", "text/plain"))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_GET

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    server = ThreadingHTTPServer(("localhost", PORT), Site)
    print(f"Open {SITE}", flush=True)
    server.serve_forever()
