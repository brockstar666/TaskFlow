#!/bin/sh
# Launches this app's MCP server under Glaze's managed Node runtime.
#
# Needed because a bare `node` in .mcp.json assumes a system Node on PATH, which is not
# guaranteed on a Glaze machine — Glaze ships its own runtime under Application Support.
# That runtime's path is VERSIONED, so it must be resolved at launch rather than pinned;
# a pinned path turns the next Glaze Node upgrade into a silent exit-127 spawn failure.
#
# Resolves everything from this script's own location, so it survives the project being
# moved or cloned elsewhere — no machine-specific paths, safe to commit.
# Same resolution as ../glaze-node.sh, which can't be reused here: it always ends in
# `exec <node> glaze.ts` rather than an arbitrary script.

set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
server="$script_dir/server.mjs"
minimum_node_major=24

case "$(uname -m)" in
  arm64) runtime_arch="arm64" ;;
  x86_64) runtime_arch="x64" ;;
  *) runtime_arch="" ;;
esac

node_binary=""
node_version_key=""
if [ -n "$runtime_arch" ]; then
  # First root covers the hidden legacy layout (sources under the host bundle); the glob
  # covers the visible Glaze folder (GLAZE-860), where no stable relative path exists.
  # Any flavor's runtime works, and the newest acceptable Node wins.
  for runtime_root in "$script_dir/../../../../node/runtime" "$HOME/Library/Application Support"/app.glaze.macos.main*/node/runtime; do
  for candidate in "$runtime_root"/node-v*-darwin-"$runtime_arch"/bin/node; do
    [ -x "$candidate" ] || continue
    candidate_info=$(
      "$candidate" -p 'const [major, minor, patch] = process.versions.node.split(".").map(Number); major + " " + (major * 1000000000000 + minor * 1000000 + patch)' 2>/dev/null || true
    )
    candidate_major=${candidate_info%% *}
    candidate_version_key=${candidate_info#* }
    case "$candidate_major:$candidate_version_key" in
      "":* | *[!0-9:]* | *:"") continue ;;
    esac
    if [ "$candidate_major" -ge "$minimum_node_major" ]; then
      if [ -z "$node_version_key" ] || [ "$candidate_version_key" -gt "$node_version_key" ]; then
        node_binary="$candidate"
        node_version_key="$candidate_version_key"
      fi
    fi
  done
  # The first root that yields an acceptable Node wins — later roots are fallbacks, not upgrades.
  if [ -n "$node_binary" ]; then
    break
  fi
  done
fi

# Fall back to a system Node when one is installed and new enough.
if [ -z "$node_binary" ]; then
  candidate=$(command -v node 2>/dev/null || true)
  if [ -n "$candidate" ]; then
    candidate_major=$("$candidate" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
    case "$candidate_major" in
      "" | *[!0-9]*) ;;
      *) [ "$candidate_major" -ge "$minimum_node_major" ] && node_binary="$candidate" ;;
    esac
  fi
fi

if [ -z "$node_binary" ]; then
  echo "run-server.sh: no Node >= $minimum_node_major found (Glaze managed runtime missing?)." >&2
  echo "Open or restart Glaze once, then retry." >&2
  exit 1
fi

exec "$node_binary" "$server" "$@"
