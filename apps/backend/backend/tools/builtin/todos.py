"""Live in-turn task checklist (`todowrite`) for multi-step agent execution."""

from __future__ import annotations

from typing import Any

from backend.tools.base import RiskLevel, Tool, ToolContext, ToolResult

_STATUS_ALIASES: dict[str, str] = {
    "pending": "pending",
    "todo": "pending",
    "queued": "pending",
    "in_progress": "in-progress",
    "in-progress": "in-progress",
    "running": "in-progress",
    "active": "in-progress",
    "working": "in-progress",
    "completed": "completed",
    "done": "completed",
    "finished": "completed",
    "cancelled": "cancelled",
    "canceled": "cancelled",
    "skipped": "cancelled",
    "failed": "cancelled",
}


def normalize_todo_items(raw_items: Any) -> list[dict[str, Any]]:
    """Normalize raw model todo payloads into canonical `@beui/todo-list` items."""
    if not isinstance(raw_items, list):
        return []

    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, entry in enumerate(raw_items, 1):
        if isinstance(entry, str):
            title = entry.strip()
            if not title:
                continue
            item_id = f"todo-{idx}"
            normalized.append({"id": item_id, "title": title, "status": "pending"})
            seen_ids.add(item_id)
            continue

        if not isinstance(entry, dict):
            continue

        title = str(entry.get("title") or entry.get("content") or entry.get("task") or "").strip()
        if not title:
            continue

        raw_id = str(entry.get("id") or f"todo-{idx}").strip() or f"todo-{idx}"
        item_id = raw_id
        if item_id in seen_ids:
            item_id = f"{raw_id}-{idx}"
        seen_ids.add(item_id)

        raw_status = str(entry.get("status") or "pending").strip().lower()
        status = _STATUS_ALIASES.get(raw_status, "pending")

        item: dict[str, Any] = {
            "id": item_id,
            "title": title,
            "status": status,
        }

        progress = entry.get("progress")
        if isinstance(progress, (int, float)) and not isinstance(progress, bool):
            item["progress"] = max(0, min(100, float(progress)))

        detail = entry.get("detail")
        if isinstance(detail, str) and detail.strip():
            item["detail"] = detail.strip()

        normalized.append(item)

    return normalized


async def todowrite(args: dict[str, Any], ctx: ToolContext) -> ToolResult:
    """Update the structured task checklist for this turn and publish it to the UI."""
    raw_todos = args.get("todos")
    if raw_todos is None:
        raw_todos = args.get("items")
    items = normalize_todo_items(raw_todos)
    if not items:
        return ToolResult.error("Provide a non-empty 'todos' array with at least one task item.")

    raw_title = args.get("title")
    title = str(raw_title).strip() if isinstance(raw_title, str) and raw_title.strip() else "To-dos"

    payload = {"title": title, "items": items}
    state_ref = ctx.extra.get("state") if hasattr(ctx, "extra") and isinstance(ctx.extra, dict) else None
    if state_ref is not None and hasattr(state_ref, "todos"):
        state_ref.todos = payload

    if ctx.events is not None:
        ctx.events.put_nowait(("todos", payload))

    completed = sum(1 for it in items if it["status"] == "completed")
    in_progress = [it["title"] for it in items if it["status"] == "in-progress"]
    active_note = f" Current active task: {in_progress[0]}." if in_progress else ""
    return ToolResult.ok(
        f"Updated {title} ({completed}/{len(items)} completed).{active_note} Continue executing."
    )


def tools() -> list[Tool]:
    """Return the live todo checklist tool."""
    return [
        Tool(
            name="todowrite",
            description=(
                "Create or update a live structured to-do checklist shown to the user while you work.\n"
                "WHEN TO USE: Multi-step tasks (3+ distinct steps), coding changes, investigations, or "
                "multi-tool workflows. Always send the full ordered list when updating status.\n"
                "WHEN NOT TO USE: Trivial 1-step questions or greetings. Keep only one task 'in_progress' "
                "at a time, and mark tasks 'completed' immediately after verifying each step."
            ),
            parameters={
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Optional short title for the checklist (default 'To-dos').",
                    },
                    "todos": {
                        "type": "array",
                        "description": "The full ordered list of tasks. Replaces the previous list.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "description": "Stable short ID for this task (e.g. 'inspect', 'fix', 'test').",
                                },
                                "title": {
                                    "type": "string",
                                    "description": "Short imperative task description.",
                                },
                                "status": {
                                    "type": "string",
                                    "enum": ["pending", "in_progress", "completed", "cancelled"],
                                    "description": "Current task status.",
                                },
                                "progress": {
                                    "type": "number",
                                    "description": "Optional 0-100 progress percentage while in_progress.",
                                },
                                "detail": {
                                    "type": "string",
                                    "description": "Optional short right-aligned metadata (e.g. '3 files', '4/4 passed').",
                                },
                            },
                            "required": ["id", "title", "status"],
                        },
                    },
                },
                "required": ["todos"],
            },
            handler=todowrite,
            risk=RiskLevel.LOW,
        )
    ]
