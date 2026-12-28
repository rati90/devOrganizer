"""Find a project's logo on its own website. No third-party logo service is asked."""
import ipaddress
import re
import socket
import time
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen

import httpx

MAX_BYTES = 500_000
MAX_SECONDS = 25
# Many projects use these, so their icon says nothing about the project.
SHARED = ("atlassian.net", "github.com", "gitlab.com", "figma.com", "miro.com", "notion.so", "notion.site",
          "google.com", "t.me", "telegram.org", "claude.ai", "slack.com")
# Being sent here means the site is behind a login, so the icon would be the gate's.
LOGIN_GATES = ("cloudflareaccess.com", "accounts.google.com", "login.microsoftonline.com", "okta.com", "auth0.com")
NOT_A_SITE = {"task", "repo", "design", "chat", "database", "server"}


def image_type(data):
    """Decide from the bytes; what a server says about its files is often wrong."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"\x00\x00\x01\x00"):
        return "image/x-icon"
    head = data[:2000].lower()
    if b"<svg" in head and b"<html" not in head:
        return "image/svg+xml"
    return None


def _belongs_to(host, domains):
    return any(host == d or host.endswith("." + d) for d in domains)


def main_domain(url):
    return ".".join((urlsplit(url).hostname or "").split(".")[-2:])


def sites(items, elsewhere=()):
    """Websites to try for a project, best first: the main domain, apps, then docs.

    A main domain that other projects (their URLs: elsewhere) use too is left out:
    it is the company's, and would give all of them the same logo.
    """
    shared = {main_domain(url) for url in elsewhere}
    main, apps, docs = [], [], []
    for item in items:
        parts = urlsplit(item["url"])
        host = parts.hostname or ""
        if (parts.scheme not in {"http", "https"} or item["type"] in NOT_A_SITE or "." not in host
                or re.fullmatch(r"[\d.]+", host) or _belongs_to(host, SHARED)):
            continue
        if main_domain(item["url"]) not in shared:
            main.append(f"https://{main_domain(item['url'])}/")
        (docs if item["type"] == "doc" else apps).append(f"{parts.scheme}://{parts.netloc}/")
    return list(dict.fromkeys(main + apps + docs))[:6]


class _Icons(HTMLParser):
    def __init__(self):
        super().__init__()
        self.found = []

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        rel = a.get("rel", "").lower().split()
        href = a.get("href", "").strip()
        if tag != "link" or not href:
            return
        apple = any(r.startswith("apple-touch-icon") for r in rel)
        if not apple and "icon" not in rel:
            return
        sizes = [int(n) for n in re.findall(r"(\d+)x\d+", a.get("sizes", "").lower())]
        svg = "svg" in a.get("type", "") or urlsplit(href).path.lower().endswith(".svg")
        self.found.append((512 if svg else max(sizes, default=180 if apple else 32), href))


def _private(host):
    try:
        return any(not ipaddress.ip_address(info[4][0].split("%")[0]).is_global for info in socket.getaddrinfo(host, None))
    except (OSError, ValueError):
        return True


def _get(client, url, asked_host):
    """Return (final url, bytes) or None. A site may not send us on into the private network."""
    for _ in range(5):
        host = urlsplit(url).hostname
        if urlsplit(url).scheme not in {"http", "https"} or not host \
                or (host != asked_host and (_belongs_to(host, LOGIN_GATES) or _private(host))):
            return None
        try:
            with client.stream("GET", url) as res:
                if res.is_redirect:
                    url = urljoin(url, res.headers.get("location", ""))
                    continue
                if res.status_code != 200:
                    return None
                data = b""
                for chunk in res.iter_bytes():
                    data += chunk
                    if len(data) > MAX_BYTES:
                        break
                return url, data
        except (httpx.HTTPError, httpx.InvalidURL, ValueError):
            return None
    return None


def find(addresses):
    """Return (mime, bytes, source url) of the first good icon, or None."""
    until = time.monotonic() + MAX_SECONDS
    with httpx.Client(timeout=6, follow_redirects=False, trust_env=False, headers={"User-Agent": "Mozilla/5.0"}) as client:
        for address in addresses:
            host = urlsplit(address).hostname
            page = _get(client, address, host)
            icons = []
            base = address
            if page:
                base = page[0]
                parser = _Icons()
                parser.feed(page[1].decode("utf-8", "replace"))
                icons = [href for _, href in sorted(parser.found, key=lambda f: -f[0])]
            for href in dict.fromkeys([*icons[:5], "/favicon.ico"]):
                if time.monotonic() > until:
                    return None
                if href.startswith("data:image/"):
                    try:
                        data, source = urlopen(href).read(), base
                    except (ValueError, OSError):
                        continue
                else:
                    got = _get(client, urljoin(base, href), host)
                    if not got:
                        continue
                    source, data = got
                mime = image_type(data)
                if mime and len(data) <= MAX_BYTES:
                    # Without the query: after a redirect it can hold login data.
                    return mime, data, "" if source.startswith("data:") else source.split("?")[0]
    return None
