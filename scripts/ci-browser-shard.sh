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

# Assign whole specs to the currently smallest shard, starting with the specs
# that have the most tests. Keeping a spec intact preserves its serial hooks.
# Playwright --test-list accepts spec paths directly.
FORCE_COLOR=0 npm run --silent test:browser -- --project="$project" --list --reporter=list |
  awk -F ' › ' -v project="  [$project]" -v shard="$index" -v total="$total" '
    $1 == project {
      tests++
      file = $2
      sub(/:[0-9]+:[0-9]+$/, "", file)
      if (!count[file]++) ordered[++files] = file
    }
    /^Total: / {
      split($0, summary, " ")
      expectedTests = summary[2]
      expectedFiles = summary[5]
    }
    END {
      if (files < total || tests != expectedTests || files != expectedFiles) {
        print "Could not select browser specs for this shard" > "/dev/stderr"
        exit 1
      }

      for (assigned = 0; assigned < files; assigned++) {
        largest = ""
        for (i = 1; i <= files; i++) {
          file = ordered[i]
          if (!owner[file] && (largest == "" || count[file] > count[largest])) largest = file
        }
        smallest = 1
        for (i = 2; i <= total; i++) if (load[i] < load[smallest]) smallest = i
        owner[largest] = smallest
        load[smallest] += count[largest]
      }

      for (i = 1; i <= files; i++) if (owner[ordered[i]] == shard) print ordered[i]
    }
  '
