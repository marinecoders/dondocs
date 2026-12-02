#!/usr/bin/env bash
set -euo pipefail

project="$1"
shard="$2"
if [[ ! "$shard" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || (( BASH_REMATCH[1] > BASH_REMATCH[2] )); then
  echo "Invalid browser shard: $shard" >&2
  exit 1
fi
index=${BASH_REMATCH[1]}
total=${BASH_REMATCH[2]}

# Interleave whole spec files so adjacent PDF-heavy specs are spread across
# jobs. A spec stays on one shard, including any serial suites and hooks.
# Playwright --test-list accepts spec paths directly.
FORCE_COLOR=0 npm run --silent test:browser -- --project="$project" --list --reporter=list |
  awk -F ' › ' -v project="  [$project]" -v offset="$((index - 1))" -v total="$total" '
    $1 == project {
      tests++
      file = $2
      sub(/:[0-9]+:[0-9]+$/, "", file)
      if (!seen[file]++ && files++ % total == offset) {
        print file
        selected++
      }
    }
    /^Total: / {
      split($0, summary, " ")
      expectedTests = summary[2]
      expectedFiles = summary[5]
    }
    END {
      if (!selected || tests != expectedTests || files != expectedFiles) {
        print "Could not select browser specs for this shard" > "/dev/stderr"
        exit 1
      }
    }
  '
