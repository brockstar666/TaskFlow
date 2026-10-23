#!/bin/sh
# Runs TaskFlow's web (PWA) build and server under Glaze's managed Node runtime.
#
#   sh web/run.sh build   # bundle the browser app into web/dist
#   sh web/run.sh serve   # start the web server on 127.0.0.1:7410 (launchd runs this)
#
# Glaze ships its own Node under Application Support at a VERSIONED path, so it is resolved
# at launch rather than pinned; a pinned path turns the next Glaze Node upgrade into a silent
# exit-127 failure. Same resolution as ../mcp/run-server.sh, which can't be reused here because
# it always ends in `exec <node> server.mjs` for the MCP server.

set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
sources_dir=$(CDPATH= cd -- "$script_dir/.." && pwd -P)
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
  echo "web/run.sh: no Node >= $minimum_node_major found (Glaze managed runtime missing?)." >&2
  echo "Open or restart Glaze once, then retry." >&2
  exit 1
fi

case "${1:-}" in
  build)
    cd "$sources_dir"
    exec "$node_binary" "$sources_dir/node_modules/vite/bin/vite.js" build --config "$script_dir/vite.config.mjs"
    ;;
  serve)
    # The workspace normalizer is shared TypeScript (main/services/workspace-types.ts), which
    # Node 24 loads directly by stripping types; silence the one-line notice it prints.
    exec "$node_binary" --disable-warning=ExperimentalWarning "$script_dir/server.mjs"
    ;;
  *)
    echo "usage: sh web/run.sh build|serve" >&2
    exit 64
    ;;
esac
