"""Tool handlers — Cartisien/engram MCP backend.

Replaces the old HTTP client that talked to the Go binary on port 7437.
Now uses the Cartisien MCP server via stdio subprocess.
"""

import json
import logging
import os
import subprocess
import threading
import time
from typing import Optional

logger = logging.getLogger(__name__)

# ─── Configuration ───────────────────────────────────────────────────────────

CARTISIEN_MCP_CMD = os.environ.get(
    "CARTISIEN_MCP_CMD",
    os.path.expanduser("~/.hermes/plugins/cartisien-engram/start.sh"),
)

# Engram's own MCP tools — don't count these in session stats
ENGRAM_TOOLS = frozenset(
    [
        "mem_search",
        "mem_save",
        "mem_update",
        "mem_delete",
        "mem_context",
        "mem_session_summary",
        "mem_get_observation",
        "mem_save_prompt",
        "mem_timeline",
        "mem_session_start",
        "mem_session_end",
        "mem_judge",
        "mem_doctor",
        "mem_current_project",
    ]
)

# ─── MCP Client (stdio subprocess) ──────────────────────────────────────────

_mcp_proc: Optional[subprocess.Popen] = None
# RLock (reentrant): _get_mcp() holds this while calling _mcp_call("initialize"),
# which re-acquires it. A plain Lock self-deadlocks on the first memory op.
_mcp_lock = threading.RLock()
_request_id = 0
_mcp_read_buffer = b""


def _get_mcp() -> subprocess.Popen:
    """Get or spawn the Cartisien MCP server subprocess."""
    global _mcp_proc, _mcp_read_buffer
    if _mcp_proc is not None and _mcp_proc.poll() is None:
        return _mcp_proc

    with _mcp_lock:
        if _mcp_proc is not None and _mcp_proc.poll() is None:
            return _mcp_proc

        logger.info("Starting Cartisien MCP server: %s", CARTISIEN_MCP_CMD)
        _mcp_read_buffer = b""
        _mcp_proc = subprocess.Popen(
            [CARTISIEN_MCP_CMD],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            # DEVNULL, not PIPE: nobody drains stderr, so a PIPE would fill its
            # ~64KB buffer and silently hang the server on its next stderr write.
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )

        # Send initialize request
        _mcp_call("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "hermes-engram-plugin", "version": "2.0.0"},
        })

        return _mcp_proc


def _mcp_call(tool_name: str, arguments: dict, timeout: float = 180.0) -> dict:
    """Call a Cartisien MCP tool via JSON-RPC stdio."""
    global _request_id
    proc = _get_mcp()
    _request_id += 1
    req_id = _request_id

    if tool_name == "initialize":
        request = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "initialize",
            "params": arguments,
        }
    else:
        request = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        }

    line = json.dumps(request) + "\n"

    with _mcp_lock:
        try:
            if proc.stdin is None or proc.stdout is None:
                return {"error": "MCP server pipes are unavailable"}
            proc.stdin.write(line)
            proc.stdin.flush()

            global _mcp_read_buffer
            # Read raw bytes so Python's TextIO buffering cannot hide a second
            # already-arrived response from select after a stale response.
            import select
            deadline = time.monotonic() + timeout
            while True:
                newline = _mcp_read_buffer.find(b"\n")
                if newline >= 0:
                    response_line = _mcp_read_buffer[:newline]
                    _mcp_read_buffer = _mcp_read_buffer[newline + 1:]
                    response = json.loads(response_line.decode("utf-8"))
                    if response.get("id") != req_id:
                        logger.debug(
                            "Ignoring stale MCP response id=%r while waiting for id=%r",
                            response.get("id"),
                            req_id,
                        )
                        continue
                    break

                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    logger.warning(
                        "Engram MCP TIMEOUT after %ss calling %r — recall/store may have been lost; do NOT treat as empty memory",
                        timeout, tool_name)
                    return {"error": f"MCP timeout after {timeout}s"}
                ready, _, _ = select.select([proc.stdout.fileno()], [], [], remaining)
                if not ready:
                    logger.warning(
                        "Engram MCP TIMEOUT after %ss calling %r — recall/store may have been lost; do NOT treat as empty memory",
                        timeout, tool_name)
                    return {"error": f"MCP timeout after {timeout}s"}
                chunk = os.read(proc.stdout.fileno(), 4096)
                if not chunk:
                    logger.warning("Engram MCP server closed stdout while calling %r", tool_name)
                    return {"error": "MCP server closed stdout"}
                _mcp_read_buffer += chunk

            if "error" in response:
                return {"error": response["error"]}

            result = response.get("result", {})

            # For tools/call, extract the text content
            if tool_name != "initialize":
                content = result.get("content", [])
                if content and isinstance(content, list):
                    text = content[0].get("text", "{}")
                    try:
                        return json.loads(text)
                    except json.JSONDecodeError:
                        return {"text": text}

            return result

        except Exception as e:
            logger.error("MCP call error: %s", e)
            return {"error": str(e)}


# ─── Session helpers ─────────────────────────────────────────────────────────


def _extract_project(directory: str) -> str:
    """Extract project name from git remote origin URL."""
    try:
        result = subprocess.run(
            ["git", "-C", directory, "remote", "get-url", "origin"],
            capture_output=True,
            text=True,
            timeout=3,
        )
        if result.returncode == 0:
            url = result.stdout.strip()
            if url:
                name = os.path.basename(url).replace(".git", "")
                if name:
                    return name
    except Exception:
        pass

    try:
        result = subprocess.run(
            ["git", "-C", directory, "rev-parse", "--show-toplevel"],
            capture_output=True,
            text=True,
            timeout=3,
        )
        if result.returncode == 0:
            root = result.stdout.strip()
            if root:
                return os.path.basename(os.path.normpath(root))
    except Exception:
        pass

    return os.path.basename(os.path.normpath(directory)) or "unknown"


def _truncate(s: str, max_chars: int) -> str:
    return s[:max_chars] + "..." if len(s) > max_chars else s


def default_session_id(project: str) -> str:
    """Generate a default session ID from project name for Hermes context."""
    safe = "".join(c if c.isalnum() else "_" for c in project)
    return f"hermes-{safe}" if safe else "hermes-default"


def _strip_private(s: str) -> str:
    """Strip <private>...</private> tags before sending to engram."""
    import re
    return re.sub(r"<private>[\s\S]*?</private>", "[REDACTED]", s).strip()


# ─── State tracked in-memory ────────────────────────────────────────────────

_known_sessions: set = set()
_tool_counts: dict = {}
_subagent_sessions: set = set()
_current_project: str = "unknown"
_current_directory: str = "unknown"


def set_session_context(directory: str) -> None:
    """Set project/directory from the current working directory (os.getcwd())."""
    global _current_project, _current_directory
    _current_project = _extract_project(directory)
    _current_directory = directory


def mark_subagent(session_id: str) -> None:
    _subagent_sessions.add(session_id)


def ensure_session(session_id: str) -> None:
    """No-op for Cartisien — sessions are implicit in the memory entries."""
    if session_id and session_id not in _known_sessions:
        _known_sessions.add(session_id)


def capture_prompt(session_id: str, content: str) -> None:
    """Capture a user prompt into engram via Cartisien remember."""
    if not session_id or session_id in _subagent_sessions:
        return
    content = _strip_private(_truncate(content, 2000))
    if len(content) <= 10:
        return
    _mcp_call("remember", {
        "content": content,
        "role": "user",
        "session_id": session_id,
    }, timeout=180.0)


def capture_tool_call(session_id: str, tool_name: str) -> None:
    """Track a tool call in engram. Skip Engram's own tools."""
    if not session_id or session_id in _subagent_sessions:
        return
    if tool_name.lower() in ENGRAM_TOOLS:
        return
    _tool_counts[session_id] = _tool_counts.get(session_id, 0) + 1


def clear_session(session_id: Optional[str]) -> None:
    """Clean up session state on deletion."""
    if session_id:
        _known_sessions.discard(session_id)
        _tool_counts.pop(session_id, None)
        _subagent_sessions.discard(session_id)


# ─── Tool Handlers ──────────────────────────────────────────────────────────
# Each receives (args: dict, **kwargs) → JSON string
# Maps old engram tool names to Cartisien MCP tools.


def mem_search(args: dict) -> str:
    """Search persistent memory. Maps to Cartisien 'search' tool."""
    try:
        query = args.get("query", "")
        mcp_args = {
            "query": query,
            "search_type": "hybrid",
            "limit": args.get("limit", 10),
        }
        if args.get("scope"):
            mcp_args.setdefault("filters", {})["tier"] = [args["scope"]]
        if args.get("type"):
            mcp_args["search_type"] = "fts" if args["type"] == "keyword" else "hybrid"

        result = _mcp_call("search", mcp_args, timeout=180.0)
        if "error" in result:
            return json.dumps({"error": result["error"]})

        # Cartisien wraps tool data under data; recall returns `memories`,
        # while search returns `results`. Accept either without treating a
        # valid recall response as an empty search result.
        data = result.get("data", result)
        results = data.get("results", data.get("memories", [])) if isinstance(data, dict) else []
        observations = []
        for r in results:
            observations.append({
                "id": r.get("memory_id", r.get("id")),
                "title": "",
                "content": r.get("content", ""),
                "type": r.get("metadata", {}).get("type", "learning") if isinstance(r.get("metadata"), dict) else "learning",
                "scope": r.get("tier", "project"),
                "project": r.get("metadata", {}).get("project", "") if isinstance(r.get("metadata"), dict) else "",
                "created_at": r.get("timestamp", ""),
                "similarity": r.get("scores", {}).get("final", 0),
            })
        return json.dumps(observations, indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_save(args: dict) -> str:
    """Save an observation. Maps to Cartisien 'remember' tool."""
    try:
        project = _current_project or "unknown"
        session_id = default_session_id(project)

        content = args.get("content", "")
        title = args.get("title", "")
        if title and content:
            full_content = f"{title}\n\n{content}"
        else:
            full_content = title or content

        # Build metadata from extra fields
        metadata = {}
        if args.get("type"):
            metadata["type"] = args["type"]
        if args.get("scope"):
            metadata["scope"] = args["scope"]
        if args.get("topic_key"):
            metadata["topic_key"] = args["topic_key"]
        metadata["project"] = project

        result = _mcp_call("remember", {
            "content": full_content,
            "role": "assistant",
            "session_id": session_id,
            "metadata": metadata,
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})

        # Return in old format
        data = result.get("data", result)
        return json.dumps({
            "id": data.get("memory_id"),
            "title": title,
            "content": content,
            "type": args.get("type", "learning"),
            "scope": args.get("scope", "project"),
            "project": project,
            "session_id": session_id,
        }, indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_update(args: dict) -> str:
    """Update an existing observation. Cartisien doesn't have update — re-remember."""
    try:
        obs_id = args.get("id")
        if not obs_id:
            return json.dumps({"error": "id is required"})

        # Cartisien doesn't have update, so we remember a new version
        content = args.get("content", "")
        title = args.get("title", "")
        if title and content:
            full_content = f"{title}\n\n{content}"
        else:
            full_content = title or content

        result = _mcp_call("remember", {
            "content": f"[UPDATED] {full_content}",
            "role": "assistant",
            "session_id": default_session_id(_current_project or "unknown"),
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps({"id": obs_id, "updated": True, "note": "Cartisien: new version created"})
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_delete(args: dict) -> str:
    """Delete an observation. Maps to Cartisien 'forget' tool."""
    try:
        obs_id = args.get("id")
        if not obs_id:
            return json.dumps({"error": "id is required"})

        result = _mcp_call("forget", {
            "confirm": True,
            "filter": {"memory_ids": [obs_id]},
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps({"id": obs_id, "deleted": True})
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_context(args: dict) -> str:
    """Get recent memory context. Maps to Cartisien 'context' tool."""
    try:
        mcp_args = {}
        if args.get("scope"):
            mcp_args["scope"] = args["scope"]

        result = _mcp_call("context", mcp_args, timeout=180.0)
        if "error" in result:
            return json.dumps({"error": result["error"]})

        # Normalize to old format
        data = result.get("data", result)
        return json.dumps(data, indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_session_summary(args: dict) -> str:
    """Save end-of-session summary. Maps to Cartisien 'remember'."""
    try:
        project = _current_project or "unknown"
        session_id = args.get("session_id") or default_session_id(project)
        content = args.get("content", "")

        result = _mcp_call("remember", {
            "content": f"Session summary: {project}\n\n{content}",
            "role": "assistant",
            "session_id": session_id,
            "metadata": {"type": "session_summary", "project": project},
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps(result.get("data", result), indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_get_observation(args: dict) -> str:
    """Get a specific observation by ID. Maps to Cartisien 'recall'."""
    try:
        obs_id = args.get("id")
        if not obs_id:
            return json.dumps({"error": "id is required"})

        # Cartisien doesn't have get-by-id, use recall with the ID
        result = _mcp_call("recall", {
            "query": obs_id,
            "limit": 1,
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})

        data = result.get("data", result)
        results = data.get("results", data.get("memories", [])) if isinstance(data, dict) else []
        match = next(
            (r for r in results if str(r.get("id", r.get("memory_id", ""))) == str(obs_id)),
            None,
        )
        if match:
            r = match
            return json.dumps({
                "id": r.get("id", r.get("memory_id")),
                "content": r.get("content", ""),
                "type": r.get("metadata", {}).get("type", "learning") if isinstance(r.get("metadata"), dict) else "learning",
                "created_at": r.get("timestamp", ""),
            }, indent=2)
        return json.dumps({"error": f"Observation {obs_id} not found"})
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_save_prompt(args: dict) -> str:
    """Save a user prompt for context. Maps to Cartisien 'remember'."""
    try:
        project = _current_project or "unknown"
        session_id = args.get("session_id") or default_session_id(project)

        result = _mcp_call("remember", {
            "content": args.get("content", ""),
            "role": "user",
            "session_id": session_id,
            "metadata": {"type": "prompt", "project": project},
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps(result.get("data", result), indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_session_start(args: dict) -> str:
    """Register session start. Cartisien: just track locally."""
    try:
        project = _current_project or "unknown"
        session_id = args.get("id") or default_session_id(project)
        ensure_session(session_id)
        return json.dumps({
            "id": session_id,
            "project": project,
            "message": f"Session started (Cartisien). ID={session_id}",
        })
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_session_end(args: dict) -> str:
    """Mark session as completed. Cartisien: save summary if provided."""
    try:
        project = _current_project or "unknown"
        session_id = args.get("id") or default_session_id(project)
        summary = args.get("summary", "")

        if summary:
            _mcp_call("remember", {
                "content": f"Session end: {project}\n\n{summary}",
                "role": "assistant",
                "session_id": session_id,
                "metadata": {"type": "session_summary", "project": project},
            }, timeout=180.0)

        clear_session(session_id)
        return json.dumps({
            "id": session_id,
            "message": f"Session ended. ID={session_id}",
        })
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_timeline(args: dict) -> str:
    """Get timeline of observations. Maps to Cartisien 'context'."""
    try:
        mcp_args = {}
        if args.get("limit"):
            mcp_args["limit"] = args["limit"]

        result = _mcp_call("context", mcp_args, timeout=180.0)
        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps(result.get("data", result), indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_stats(args: dict) -> str:
    """Get memory statistics. Maps to Cartisien 'stats'."""
    try:
        result = _mcp_call("stats", {}, timeout=180.0)
        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps(result.get("data", result), indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


def mem_judge(args: dict) -> str:
    """Record a verdict on a pending memory conflict. Not available in Cartisien."""
    return json.dumps(
        {"error": "mem_judge is not available in Cartisien/engram."}
    )


def mem_doctor(args: dict) -> str:
    """Run operational diagnostics. Not available in Cartisien."""
    return json.dumps(
        {"error": "mem_doctor is not available in Cartisien/engram."}
    )


def mem_current_project(args: dict) -> str:
    """Detect current project from working directory. Uses _current_project set by hook."""
    project = _current_project or "unknown"
    return json.dumps(
        {
            "project": project,
            "directory": _current_directory or os.getcwd(),
            "source": "hermes_plugin",
        }
    )


def mem_capture_passive(args: dict) -> str:
    """Extract and save structured learnings from text output. Maps to Cartisien 'remember'."""
    try:
        project = _current_project or "unknown"
        session_id = args.get("session_id") or default_session_id(project)

        result = _mcp_call("remember", {
            "content": args.get("content", ""),
            "role": "assistant",
            "session_id": session_id,
            "metadata": {
                "type": "passive_capture",
                "project": project,
                "source": args.get("source", "passive_capture"),
            },
        }, timeout=180.0)

        if "error" in result:
            return json.dumps({"error": result["error"]})
        return json.dumps(result.get("data", result), indent=2)
    except Exception as e:
        return json.dumps({"error": str(e)})


# ─── Tool Registry ──────────────────────────────────────────────────────────
# Maps schema name → handler function.
# Each receives (args: dict, **kwargs) → JSON string
