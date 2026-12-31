#!/usr/bin/env bash
set -euo pipefail

# Stop ONLY listening dev servers on ports 4174, 4175 (Vite) and 8787 (Wrangler), never connected clients.
for port in 4174 4175 8787; do
  pids=$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)
  if [[ -n "$pids" ]]; then
    echo "Stopping listening server(s) on port $port: $pids"
    kill $pids 2>/dev/null || true
  fi
done
echo "All preview/local dev ports (4174, 4175, 8787) stopped."
