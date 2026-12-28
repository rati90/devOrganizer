"""Send a saved API request. GET only, so a click cannot change anything by design of HTTP.

Secrets are never stored with a request: a header value names one as ${CMS_TOKEN},
and it is filled in here, from db/data/secrets.env, at the moment of sending.
"""
import json
import os
import re
import time

import httpx

from .db import DB_DIR

MAX_BYTES = 2_000_000
MAX_SECONDS = 30
PLACEHOLDER = re.compile(r"\$\{(\w+)\}")
SECRET_HEADER = re.compile(r"auth|cookie|token|secret|password|api-?key", re.I)


class RequestProblem(Exception):
    """A problem to show to the person as it is."""


def holds_plain_secret(header):
    return bool(SECRET_HEADER.search(header["name"]) and header["value"].strip()
                and not PLACEHOLDER.search(header["value"]))


def load_secrets():
    path = os.environ.get("DEVORG_SECRETS", DB_DIR / "data" / "secrets.env")
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except FileNotFoundError:
        return {}
    pairs = (line.split("=", 1) for line in lines if "=" in line and not line.lstrip().startswith("#"))
    return {name.strip(): value.strip().strip("\"'") for name, value in pairs}


def fill(value, secrets):
    def one(match):
        if not secrets.get(match[1]):
            raise RequestProblem(f"{match[1]} is not in db/data/secrets.env")
        return secrets[match[1]]
    return PLACEHOLDER.sub(one, value)


def run(url, headers):
    secrets = load_secrets()
    filled = {h["name"]: fill(h["value"], secrets) for h in headers}
    started = time.monotonic()
    try:
        target = httpx.URL(url)
        if target.scheme not in {"http", "https"} or not target.host:
            raise RequestProblem("The address must start with http:// or https://")
        # In Docker, "localhost" is the container; the person means their computer.
        alias = os.environ.get("LOCALHOST_ALIAS")
        if alias and target.host in {"localhost", "127.0.0.1"}:
            filled.setdefault("Host", target.netloc.decode())
            target = target.copy_with(host=alias)
        # Redirects are reported, not followed: following could hand a token to another host.
        with httpx.Client(timeout=15, follow_redirects=False, trust_env=False) as client:
            with client.stream("GET", target, headers=filled) as res:
                body, truncated = b"", False
                for chunk in res.iter_bytes():
                    body += chunk
                    if len(body) > MAX_BYTES or time.monotonic() - started > MAX_SECONDS:
                        body, truncated = body[:MAX_BYTES], True
                        break
                encoding = res.charset_encoding or "utf-8"
    except httpx.TimeoutException:
        raise RequestProblem("No answer in 15 seconds. Is the VPN on?")
    except httpx.ConnectError as exc:
        if "CERTIFICATE" in str(exc).upper():
            raise RequestProblem("The server's certificate is not trusted here")
        raise RequestProblem("Could not connect. Check the address, and that the VPN is on")
    except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
        raise RequestProblem(f"The request could not be sent ({type(exc).__name__})")

    try:
        text = body.decode(encoding, "replace")
    except LookupError:
        text = body.decode("utf-8", "replace")
    is_json = False
    if not truncated:
        try:
            # Formatted here because JavaScript would round long numeric ids.
            text, is_json = json.dumps(json.loads(text), indent=2, ensure_ascii=False), True
        except (ValueError, RecursionError):
            pass
    return {
        "status": res.status_code, "reason": res.reason_phrase, "ms": round((time.monotonic() - started) * 1000),
        "size": len(body), "type": res.headers.get("content-type", ""), "location": res.headers.get("location", ""),
        "body": text, "json": is_json, "truncated": truncated,
    }
