# Ratchet Dashboard Plugin for Hermes Agent

A dashboard plugin that brings **live ratchet-mode monitoring** to the Hermes Agent web dashboard. Watch your auto-optimization workspace evolve in real-time with experiment telemetry, agent session analytics, and retro-cyberpunk visuals.

## Features

- **Live Git Watcher** — polls workspace every 2s, streams updates via SSE
- **Experiment History** — score waterfall, commit graph, best-score tracking
- **Agent Telemetry** — session counts, token estimates, model/tool breakdowns
- **Toast Notifications** — pops up when new experiments arrive
- **Hermes Native** — uses the official Plugin SDK (React + shadcn components)

## Install

```bash
# Clone into your Hermes plugins directory
git clone https://github.com/jkmack000/hermes-ratchet-plugin.git \
  ~/.hermes/plugins/ratchet

# Restart Hermes dashboard
hermes dashboard
```

Then open the dashboard and click the **Ratchet** tab.

## Configure

Set the watched workspace via environment variable:

```bash
export RATCHET_WORKSPACE="~/auto-research"
```

Or POST to the plugin API after the dashboard starts:

```bash
curl -X POST http://localhost:9119/api/plugins/ratchet/config \
  -H "Content-Type: application/json" \
  -d '{"workspace": "/home/you/auto-research"}'
```

## File Structure

```
~/.hermes/plugins/ratchet/dashboard/
├── manifest.json      # plugin registration
├── plugin_api.py      # FastAPI router (backend)
└── dist/index.js      # React IIFE frontend (SDK-based)
```

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /api/plugins/ratchet/info` | Current state (best score, workspace, etc.) |
| `GET /api/plugins/ratchet/experiments` | Full experiment list |
| `GET /api/plugins/ratchet/sse` | Server-sent events stream |
| `GET /api/plugins/ratchet/telemetry/metrics` | Aggregate agent metrics |
| `GET /api/plugins/ratchet/telemetry/sessions` | Recent session list |

## Screenshot

*(Add screenshot here after first run)*

## License

MIT
