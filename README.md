# MAB — Mobile Agent Bridge

Personal AI device-control system. Server (Node) + Android bridge app + tooling.

## Layout
- `server/` — Node.js server (REST + MCP), phone sandbox tools, beacon
- `android/` — Android bridge app (Kotlin/Gradle) — source recovered via decompile, to be cleaned up
- `docs/` — design docs, runbooks, progress
- `tools/` — build & utility scripts

## Server
```
cd server && npm install && node src/server.js
```
