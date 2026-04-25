"""
Ratchet Dashboard Plugin — Backend API routes.
Mounted at /api/plugins/ratchet/ by the dashboard plugin system.
"""

import asyncio
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import AsyncGenerator, Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

router = APIRouter()

# ---------------------------------------------------------------------------
# Data models
# ---------------------------------------------------------------------------

class Experiment(BaseModel):
    id: str
    timestamp: str
    score: float
    score_delta: float = 0.0
    status: str
    message: str = ""
    branch: str = "main"
    author: str = ""
    duration_ms: int = 0

class RatchetState(BaseModel):
    workspace: str = ""
    running: bool = False
    best_score: float = float("inf")
    best_commit: str = ""
    total_experiments: int = 0
    start_time: str = ""
    current_epoch: int = 0
    log_tail: list[str] = []

class ConfigUpdate(BaseModel):
    workspace: str

# ---------------------------------------------------------------------------
# Global mutable state (per-process)
# ---------------------------------------------------------------------------

STATE = RatchetState()
EXPERIMENTS: list[Experiment] = []
LOCK = asyncio.Lock()

DEFAULT_WORKSPACE = os.environ.get("RATCHET_WORKSPACE", str(Path.home() / "auto-research"))
STATE.workspace = DEFAULT_WORKSPACE

# ---------------------------------------------------------------------------
# Git helpers
# ---------------------------------------------------------------------------

def _run_git(args: list[str], cwd: str) -> str:
    result = subprocess.run(
        ["git", *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=10,
    )
    if result.returncode != 0:
        raise RuntimeError(f"git failed: {result.stderr}")
    return result.stdout.strip()

def parse_score_from_message(msg: str) -> Optional[float]:
    patterns = [
        r"score[:=]([-+]?\d+\.?\d*)",
        r"best[:=]([-+]?\d+\.?\d*)",
        r"loss[:=]([-+]?\d+\.?\d*)",
    ]
    for pat in patterns:
        m = re.search(pat, msg, re.IGNORECASE)
        if m:
            return float(m.group(1))
    return None

def parse_score_from_file(workspace: str) -> Optional[float]:
    candidates = ["score.txt", "best_score.txt", "experiments.json"]
    for fname in candidates:
        fpath = Path(workspace) / fname
        if not fpath.exists():
            continue
        try:
            if fname.endswith(".json"):
                data = json.loads(fpath.read_text())
                if isinstance(data, dict):
                    return float(data.get("best_score", data.get("score", 0)))
                if isinstance(data, list) and data:
                    return float(data[-1].get("score", 0))
            else:
                text = fpath.read_text().strip().splitlines()[0]
                return float(text)
        except Exception:
            continue
    return None

def fetch_git_history(workspace: str) -> list[Experiment]:
    if not (Path(workspace) / ".git").exists():
        return []

    log_format = "%H|%ci|%s|%an"
    raw = _run_git(
        ["log", "--all", f"--format={log_format}", "--date=iso"],
        cwd=workspace,
    )

    experiments: list[Experiment] = []
    best = float("inf")

    for line in raw.splitlines():
        parts = line.split("|", 3)
        if len(parts) < 4:
            continue
        commit_hash, ts_str, msg, author = parts
        score = parse_score_from_message(msg)
        if score is None:
            score = parse_score_from_file(workspace) or 0.0

        delta = score - best if best != float("inf") else 0.0
        status = "baseline" if best == float("inf") else ("improved" if score < best else "reverted")
        if score < best:
            best = score

        experiments.append(
            Experiment(
                id=commit_hash[:8],
                timestamp=ts_str,
                score=score,
                score_delta=round(delta, 6),
                status=status,
                message=msg,
                author=author,
            )
        )

    return list(reversed(experiments))

# ---------------------------------------------------------------------------
# Background watcher
# ---------------------------------------------------------------------------

async def _watcher_loop():
    last_head = ""
    while True:
        await asyncio.sleep(2)
        ws = STATE.workspace
        if not ws or not (Path(ws) / ".git").exists():
            continue
        try:
            head = _run_git(["rev-parse", "HEAD"], cwd=ws)
            if head == last_head:
                continue
            last_head = head
            exps = fetch_git_history(ws)
            async with LOCK:
                global EXPERIMENTS
                EXPERIMENTS = exps
                if exps:
                    best = min(exps, key=lambda e: e.score)
                    STATE.best_score = best.score
                    STATE.best_commit = best.id
                    STATE.total_experiments = len(exps)
                STATE.running = True
                log_raw = _run_git(["log", "-5", "--oneline"], cwd=ws)
                STATE.log_tail = log_raw.splitlines()
        except Exception:
            continue

# ---------------------------------------------------------------------------
# Telemetry
# ---------------------------------------------------------------------------

SESSION_DIR = Path.home() / ".hermes" / "sessions"

def load_sessions(limit: int = 200) -> list[dict]:
    sessions = []
    if not SESSION_DIR.exists():
        return sessions
    files = sorted(SESSION_DIR.glob("*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)
    for f in files[:limit]:
        msgs = []
        try:
            with f.open("r", encoding="utf-8", errors="ignore") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        msgs.append(json.loads(line))
                    except Exception:
                        continue
        except Exception:
            continue
        if not msgs:
            continue
        meta = msgs[0] if msgs[0].get("role") == "system" else {}
        tools = [m for m in msgs if m.get("role") == "tool"]
        user_assistant = [m for m in msgs if m.get("role") in ("user", "assistant")]
        errors = [m for m in msgs if m.get("role") == "tool" and "error" in str(m.get("content", "")).lower()]
        model = meta.get("model", "")
        if not model and len(user_assistant) > 1:
            model = user_assistant[-1].get("model", "")
        start_ts = msgs[0].get("timestamp", "")
        end_ts = msgs[-1].get("timestamp", "")
        duration = 0
        if start_ts and end_ts:
            try:
                duration = (datetime.fromisoformat(end_ts) - datetime.fromisoformat(start_ts)).total_seconds()
            except Exception:
                pass
        sessions.append({
            "id": f.stem,
            "messages": len(msgs),
            "tool_calls": len(tools),
            "errors": len(errors),
            "model": model,
            "platform": meta.get("platform", "cli"),
            "start": start_ts,
            "end": end_ts,
            "duration": round(duration, 1),
            "tokens_est": sum(len(str(m.get("content",""))) for m in user_assistant) // 4,
        })
    return sessions

def get_aggregate_metrics(sessions: list[dict]) -> dict:
    total = len(sessions)
    msgs = sum(s["messages"] for s in sessions)
    tools = sum(s["tool_calls"] for s in sessions)
    errors = sum(s["errors"] for s in sessions)
    tokens = sum(s["tokens_est"] for s in sessions)
    models: dict[str, int] = {}
    platforms: dict[str, int] = {}
    tool_names: dict[str, int] = {}
    for s in sessions:
        m = s.get("model", "unknown")
        if m:
            models[m] = models.get(m, 0) + 1
        p = s.get("platform", "cli")
        platforms[p] = platforms.get(p, 0) + 1
        # tool name extraction not available from aggregate; use generic
    avg_dur = sum(s["duration"] for s in sessions) / total if total else 0
    return {
        "total_sessions": total,
        "total_messages": msgs,
        "total_tool_calls": tools,
        "total_est_tokens": tokens,
        "total_errors": errors,
        "avg_duration": round(avg_dur, 1),
        "model_breakdown": models,
        "platform_breakdown": platforms,
        "tool_breakdown": tool_names,
        "active_last_hour": len([s for s in sessions if s.get("duration", 0) < 3600]),
        "active_last_day": len([s for s in sessions if s.get("duration", 0) < 86400]),
    }

def get_hourly_activity(sessions: list[dict], hours: int = 24) -> list[dict]:
    now = datetime.now(timezone.utc)
    buckets = {}
    for s in sessions:
        ts = s.get("start", "")
        if not ts:
            continue
        try:
            dt = datetime.fromisoformat(ts)
            h = int((now - dt).total_seconds() // 3600)
            if 0 <= h < hours:
                buckets[h] = buckets.get(h, 0) + s.get("messages", 0)
        except Exception:
            continue
    return [{"hour": h, "messages": buckets.get(h, 0)} for h in range(hours)][::-1]

# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.on_event("startup")
async def startup_event():
    asyncio.create_task(_watcher_loop())
    if STATE.workspace and (Path(STATE.workspace) / ".git").exists():
        try:
            exps = fetch_git_history(STATE.workspace)
            async with LOCK:
                global EXPERIMENTS
                EXPERIMENTS = exps
                if exps:
                    best = min(exps, key=lambda e: e.score)
                    STATE.best_score = best.score
                    STATE.best_commit = best.id
                    STATE.total_experiments = len(exps)
        except Exception:
            pass

@router.get("/info")
async def info():
    async with LOCK:
        return STATE.model_dump()

@router.get("/experiments")
async def experiments():
    async with LOCK:
        return [e.model_dump() for e in EXPERIMENTS]

@router.get("/experiments/latest")
async def latest():
    async with LOCK:
        if not EXPERIMENTS:
            raise HTTPException(status_code=404, detail="No experiments found")
        return EXPERIMENTS[-1].model_dump()

@router.get("/sse")
async def sse(request: Request):
    async def event_stream() -> AsyncGenerator[str, None]:
        async with LOCK:
            current_len = len(EXPERIMENTS)
            payload = {
                "state": STATE.model_dump(),
                "latest": EXPERIMENTS[-1].model_dump() if EXPERIMENTS else None,
                "count": current_len,
            }
        yield f"data: {json.dumps(payload)}\n\n"
        last_len = current_len
        while True:
            await asyncio.sleep(1)
            if await request.is_disconnected():
                break
            async with LOCK:
                current_len = len(EXPERIMENTS)
                payload = {
                    "state": STATE.model_dump(),
                    "latest": EXPERIMENTS[-1].model_dump() if EXPERIMENTS else None,
                    "count": current_len,
                }
            if current_len != last_len:
                last_len = current_len
                yield f"data: {json.dumps(payload)}\n\n"
    return StreamingResponse(event_stream(), media_type="text/event-stream")

@router.post("/config")
async def update_config(cfg: ConfigUpdate):
    ws = Path(cfg.workspace).expanduser().resolve()
    if not (ws / ".git").exists():
        raise HTTPException(status_code=400, detail="Path is not a git repository")
    async with LOCK:
        STATE.workspace = str(ws)
        global EXPERIMENTS
        EXPERIMENTS = fetch_git_history(str(ws))
    return {"workspace": str(ws), "experiments_loaded": len(EXPERIMENTS)}

# Telemetry endpoints
@router.get("/telemetry/sessions")
async def telemetry_sessions(limit: int = 50):
    return load_sessions(limit=limit)

@router.get("/telemetry/metrics")
async def telemetry_metrics():
    sessions = load_sessions(limit=200)
    return get_aggregate_metrics(sessions)

@router.get("/telemetry/activity")
async def telemetry_activity(hours: int = 24):
    sessions = load_sessions(limit=200)
    return get_hourly_activity(sessions, hours=hours)
