#!/usr/bin/env bash
set -euo pipefail

# HTTP mirror retries can exhaust the job before tests start. Preserve source
# priorities and repository settings, but use HTTPS for Ubuntu downloads.
# Browser dependencies do not use the runner's Microsoft Ubuntu product feed.
# An optional APT directory lets the fixture tests run without changing the host.
sudo python3 - "${1:-/etc/apt}" <<'PY'
from pathlib import Path
import re
import sys

root = Path(sys.argv[1])
if not root.is_dir():
    raise SystemExit(f"APT directory does not exist: {root}")

ubuntu_url = re.compile(
    r"https?://((?:[a-z0-9-]+\.)*archive\.ubuntu\.com|security\.ubuntu\.com|ports\.ubuntu\.com)(?=[:/\s]|$)"
)

microsoft_ubuntu = re.compile(r"https?://packages\.microsoft\.com/ubuntu/\d+\.\d+/prod/?")
legacy_source = re.compile(r"^[ \t]*deb(?:-src)?[ \t]+(?:\[[^\n\]]*\][ \t]+)?(\S+)", re.MULTILINE)
deb822_uris = re.compile(r"^URIs:[ \t]*([^\n]*(?:\n[ \t]+[^\n]*)*)", re.MULTILINE | re.IGNORECASE)
deb822_enabled = re.compile(r"^Enabled:[^\n]*", re.MULTILINE | re.IGNORECASE)


def without_microsoft_feed(source, suffix):
    if suffix == ".list":
        return "".join(line for line in source.splitlines(keepends=True)
                       if not ((entry := legacy_source.match(line)) and microsoft_ubuntu.fullmatch(entry[1])))
    if suffix != ".sources":
        return source

    # Preserve other stanzas and shared settings (Suites, Signed-By, etc.).
    def filter_stanza(stanza):
        field = deb822_uris.search(stanza)
        if not field:
            return stanza
        uris = field[1].split()
        remaining = [uri for uri in uris if not microsoft_ubuntu.fullmatch(uri)]
        if remaining == uris:
            return stanza
        if remaining:
            return stanza[:field.start()] + "URIs: " + " ".join(remaining) + stanza[field.end():]
        if deb822_enabled.search(stanza):
            return deb822_enabled.sub("Enabled: no", stanza)
        return "Enabled: no\n" + stanza

    return "".join(filter_stanza(stanza) for stanza in re.split(r"(\n[ \t]*\n)", source))


def https_archive(match):
    host = match[1]
    if host == "azure.archive.ubuntu.com" or host.endswith(".ec2.archive.ubuntu.com"):
        host = "archive.ubuntu.com"
    return "https://" + host

files = [root / "sources.list", *root.glob("apt-mirrors*.txt"),
         *root.glob("sources.list.d/*.list"), *root.glob("sources.list.d/*.sources")]
changed = 0
for path in files:
    if not path.is_file():
        continue
    source = path.read_text()
    updated = ubuntu_url.sub(https_archive, without_microsoft_feed(source, path.suffix))
    if updated != source:
        path.write_text(updated)
        changed += 1

# Runner configuration can sort after numeric prefixes. APT applies the last
# setting for each key, so keep our transport limits after the runner's files.
config = root / "apt.conf.d/zzzz-dondocs-ci-transport"
config.parent.mkdir(exist_ok=True)
config.write_text('Acquire::Retries "2";\nAcquire::http::Timeout "20";\nAcquire::https::Timeout "20";\n')
print(f"Prepared {changed} APT source files for browser dependencies; retries and timeouts are bounded.")
PY

if [[ $# -eq 0 ]]; then
  apt-config dump Acquire::Retries Acquire::http::Timeout Acquire::https::Timeout
fi
