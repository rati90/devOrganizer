"""Pure helpers: clean a link, and guess what it is from its address alone.

Nothing here touches the network, so internal hostnames never leave the machine.
"""
import re
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit, urlunsplit

TYPES = ["service", "api", "database", "server", "workflow", "repo", "doc", "design", "task", "chat"]
ENVS = ["", "prod", "staging", "test", "local"]

SECRET_PARAMS = {
    "access_token", "refresh_token", "id_token", "token", "api_key", "apikey",
    "password", "passwd", "secret", "client_secret", "sig", "signature",
}
# One-time values of a login redirect. "state" alone can be legitimate
# (?state=open), so these are dropped only when the URL is an OAuth one.
OAUTH_PARAMS = {"state", "nonce", "code", "session_state", "code_challenge", "code_challenge_method"}
OAUTH_MARKERS = {"response_type", "code_challenge", "session_state"}

ENV_WORDS = {
    "prod": "prod", "production": "prod",
    "stg": "staging", "stage": "staging", "staging": "staging",
    "test": "test", "sandbox": "test", "demo": "test", "dev": "test", "qa": "test", "uat": "test",
}
TELEGRAM = {"t.me", "telegram.me", "web.telegram.org"}
JIRA_KEY = re.compile(r"/browse/([A-Z][A-Z0-9_]+-\d+)")
ROOT_FOLDERS = {
    "bookmarks", "bookmarks bar", "bookmarks toolbar", "bookmarks menu", "other bookmarks",
    "mobile bookmarks", "favorites", "панель закладок", "другие закладки", "избранное",
}


def split(url):
    try:
        parts = urlsplit(url)
        parts.port  # raises on a malformed port
        return parts
    except ValueError:
        return None


# git@host:group/project.git, the form Git servers offer for SSH
SCP_REMOTE = re.compile(r"[\w.-]+@([\w.-]+):(?!\d+(?:/|$))([\w./~-]+)")


def is_git_remote(url):
    parts = split(url)
    return bool(SCP_REMOTE.fullmatch(url) or parts and parts.netloc and parts.path.endswith(".git"))


def clean_url(url):
    """Return (url, removed): secrets and one-time login values are taken out."""
    url = url.strip()
    if re.fullmatch(r"@\w{4,32}", url):
        url = "https://t.me/" + url[1:]
    elif re.match(r"(t|telegram)\.me/", url):
        url = "https://" + url
    parts = split(url)
    if not parts or not parts.netloc:
        return url, []
    removed = []
    netloc = parts.netloc
    if "@" in netloc:
        user, host = netloc.rsplit("@", 1)
        if ":" in user:
            netloc = f"{user.split(':', 1)[0]}@{host}"
            removed.append("password")
        if parts.scheme in {"http", "https"}:
            netloc = host  # https://TOKEN@host/… is how Git tools write an access token
            removed = ["login"]
    pairs = parts.query.split("&") if parts.query else []
    names = {unquote(p.split("=", 1)[0]).lower() for p in pairs}
    drop = SECRET_PARAMS | (OAUTH_PARAMS if names & OAUTH_MARKERS else set())
    kept = []
    for pair in pairs:
        name = unquote(pair.split("=", 1)[0]).lower()
        if name in drop:
            removed.append(name)
        else:
            kept.append(pair)
    if not removed:
        return url, []
    return urlunsplit((parts.scheme, netloc, parts.path, "&".join(kept), parts.fragment)), removed


def host_of(url):
    scp = SCP_REMOTE.fullmatch(url)
    if scp:
        return scp[1]
    parts = split(url)
    return (parts.hostname or "") if parts else ""


def guess_env(url):
    host = host_of(url)
    if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"}:
        return "local"
    # The last label is the TLD, and ".dev" is a TLD, not an environment.
    for word in re.split(r"[.\-]", host.rpartition(".")[0]):
        if word in ENV_WORDS:
            return ENV_WORDS[word]
    return ""


def guess_type(url):
    if is_git_remote(url):
        return "repo"
    parts = split(url)
    if not parts:
        return "service"
    scheme, host, path = parts.scheme.lower(), parts.hostname or "", parts.path.lower()
    first = host.split(".")[0]
    if scheme.split("+")[0] in {"postgres", "postgresql", "mysql", "redis", "mongodb", "clickhouse"}:
        return "database"
    if scheme in {"ssh", "sftp", "rdp", "vnc"}:
        return "server"
    if scheme == "tg" or host in TELEGRAM or first in {"mattermost", "slack"} or host.endswith(".slack.com"):
        return "chat"
    if JIRA_KEY.search(parts.path) or re.search(r"/(issues|pull|merge_requests)/\d+", path):
        return "task"
    if host in {"figma.com", "www.figma.com", "miro.com", "www.miro.com"}:
        return "design"
    if first.startswith("n8n"):
        return "workflow"
    if re.match(r"(pgadmin|adminer|phpmyadmin)", first):
        return "database"
    if host == "github.com" or first == "gitlab":
        return "repo"
    if (first in {"docs", "doc", "wiki", "developer", "developers"} or path.startswith("/wiki")
            or host.endswith(("notion.so", "notion.site", "readme.io", "gitbook.io"))
            or re.search(r"/(docs?|swagger|redoc|[\w-]*api/index\.html)(/|$)", path)):
        return "doc"
    if path.startswith("/api/"):
        return "api"
    return "service"


def guess_title(url):
    if is_git_remote(url):
        return url.rstrip("/").rsplit("/", 1)[-1].rsplit(":", 1)[-1].removesuffix(".git")
    parts = split(url)
    if not parts or not parts.hostname:
        return url[:80]
    key = JIRA_KEY.search(parts.path)
    if key:
        return key.group(1)
    host = parts.hostname.removeprefix("www.")
    if host in TELEGRAM:
        name = re.fullmatch(r"/(?:s/)?(\w{4,32})/?", parts.path)
        return "@" + name[1] if name else "Telegram chat"
    if host == "github.com":
        return "/".join(parts.path.strip("/").split("/")[:2]) or host
    return host


def guess(url):
    url, removed = clean_url(url)
    return {"url": url, "removed": removed, "title": guess_title(url),
            "type": guess_type(url), "env": guess_env(url)}


class _Bookmarks(HTMLParser):
    """Netscape bookmark file: <H3>folder</H3><DL> ...<A HREF>title</A>... </DL>"""

    def __init__(self):
        super().__init__()
        self.stack, self.pending, self.found = [], "", []
        self.capture, self.text, self.href = None, "", ""

    def handle_starttag(self, tag, attrs):
        if tag == "dl":
            self.stack.append(self.pending)
            self.pending = ""
        elif tag in {"h3", "a"}:
            self.capture, self.text = tag, ""
            self.href = dict(attrs).get("href") or ""

    def handle_data(self, data):
        if self.capture:
            self.text += data

    def handle_endtag(self, tag):
        if tag == "dl" and self.stack:
            self.stack.pop()
        elif tag == self.capture:
            text = self.text.strip()
            if tag == "h3":
                self.pending = text
            elif self.href.startswith(("http://", "https://")):
                folder = next((f for f in reversed(self.stack) if f), "")
                self.found.append({
                    "url": self.href, "title": text,
                    "folder": "" if folder.lower() in ROOT_FOLDERS else folder})
            self.capture = None


def parse_import(text):
    """Accept a browser bookmark export, or plain text with one link per line."""
    if re.search(r"<a\s[^>]*href", text, re.I):
        parser = _Bookmarks()
        parser.feed(text)
        return parser.found
    return [{"url": m, "title": "", "folder": ""} for m in re.findall(r"https?://\S+", text)]
