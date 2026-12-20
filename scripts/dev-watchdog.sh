#!/bin/bash
# Keeps the Next.js dev server alive — restarts it whenever it dies.
cd /home/z/my-project
while true; do
  if ! curl -s -o /dev/null -m 5 http://localhost:3000/; then
    echo "[watchdog] $(date '+%H:%M:%S') dev server down — restarting..."
    pkill -9 -f "next dev" 2>/dev/null
    sleep 2
    setsid bun run dev >> /home/z/my-project/dev.log 2>&1 < /dev/null &
    sleep 12
  fi
  sleep 10
done
