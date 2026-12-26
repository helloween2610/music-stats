#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
probe_dist="${STATS_WEBKIT_DIST:-$PWD/dist-web}"
probe_entry="${STATS_WEBKIT_ENTRY:-mac.html}"
[ -f "$probe_dist/$probe_entry" ] || { echo 'Run npm run build:web first.'; exit 1; }
probe_dir="$(mktemp -d "${TMPDIR:-/tmp}/stats-webkit.XXXXXX")"
probe_server_pid=''
cleanup() {
  if [ -n "$probe_server_pid" ]; then
    kill "$probe_server_pid" 2>/dev/null || true
    wait "$probe_server_pid" 2>/dev/null || true
  fi
  rm -rf "$probe_dir"
}
trap cleanup EXIT
swiftc tests/standalone-webkit-smoke.swift -o "$probe_dir/smoke" -framework AppKit -framework WebKit
node - "$probe_dir/probe-cover.js" <<'JS'
require('esbuild').buildSync({entryPoints:['src/lib/playlist-cover-store.ts'],bundle:true,format:'esm',outfile:process.argv[2],define:{'import.meta.env':'{}'}});
JS
# Serve the test helper outside the distributable. Every application fetch is
# intercepted in the ephemeral WKWebView; no real sync/playback is performed.
python3 - "$probe_dist" "$probe_dir" <<'PY' > "$probe_dir/server.log" 2>&1 &
import http.server, pathlib, sys
root, probe = sys.argv[1:]
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs): super().__init__(*args,directory=root,**kwargs)
    def translate_path(self,path):
        if path.split('?')[0]=='/probe-cover.js': return str(pathlib.Path(probe)/'probe-cover.js')
        return super().translate_path(path)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
(pathlib.Path(probe)/'port').write_text(str(server.server_port))
server.serve_forever()
PY
probe_server_pid=$!
for attempt in {1..50}; do
  [ -s "$probe_dir/port" ] && break
  sleep .1
done
probe_port="$(cat "$probe_dir/port")"
"$probe_dir/smoke" "http://127.0.0.1:$probe_port/$probe_entry"
"$probe_dir/smoke" "http://127.0.0.1:$probe_port/$probe_entry?native=1&bridgePort=1"
