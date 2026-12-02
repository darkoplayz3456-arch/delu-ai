#!/bin/bash
pkill -f "bun.*pc-bridge" 2>/dev/null
sleep 1
cd /home/z/my-project/mini-services/pc-bridge
nohup bun --hot index.ts > /tmp/pc-bridge.log 2>&1 &
sleep 2
curl -s http://127.0.0.1:3004/health
