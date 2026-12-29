#!/usr/bin/env python3
"""
0-Quota Local Selector Micro-Patch Drafter.

Reads a `dom_snapshot_diff.json` emitted by `node scripts/verify_cdp.js --healthcheck`,
extracts matching selector context from `engine/core.js` and `scripts/verify_cdp.js`,
and queries local LM Studio (`http://localhost:1234/v1`, model `qwen/qwen3-14b`)
to emit a DRY-RUN unified diff proposal.

Safety guarantees:
- NEVER modifies tracked repository files in place.
- NEVER runs git add / commit / push.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Iterable

DEFAULT_ENDPOINT = os.environ.get("AGY_LM_BASE_URL", "http://localhost:1234/v1")
DEFAULT_MODEL = os.environ.get("AGY_LM_MODEL", "qwen/qwen3-14b")
SELECTOR_PATTERNS = re.compile(
    r"(data-testid|surface-composer|sidebar-navigation-items|aux-pane-split|agy-custom-theme-sidebar-btn|holiday-snow-overlay|@container/titlebar|location-selector-trigger|project-selector-trigger)"
)


def extract_selector_context(file_path: Path, max_lines: int = 45) -> list[str]:
    if not file_path.is_file():
        return []
    hits: list[str] = []
    for idx, line in enumerate(file_path.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
        if SELECTOR_PATTERNS.search(line):
            hits.append(f"L{idx}: {line.strip()[:160]}")
            if len(hits) >= max_lines:
                break
    return hits


def build_patch_prompt(diff_data: dict, repo_root: Path) -> str:
    core_ctx = extract_selector_context(repo_root / "engine" / "core.js", max_lines=40)
    verify_ctx = extract_selector_context(repo_root / "scripts" / "verify_cdp.js", max_lines=25)
    compact_diff = json.dumps(diff_data, ensure_ascii=False, indent=2)
    return (
        "You are drafting a DRY-RUN selector micro-patch for antigravity-we-sync after an Antigravity UI update.\n"
        "Constraints:\n"
        "- Output ONLY a concise unified diff (`--- a/...` / `+++ b/...`) targeting broken selectors.\n"
        "- NEVER introduce live CSS `backdrop-filter: blur(...)` or `shadowBlur`.\n"
        "- Preserve fallback selectors for older Antigravity builds where practical.\n\n"
        f"DOM Snapshot Mismatch (`dom_snapshot_diff.json`):\n{compact_diff}\n\n"
        "Current `engine/core.js` selector lines:\n"
        + "\n".join(core_ctx)
        + "\n\nCurrent `scripts/verify_cdp.js` selector lines:\n"
        + "\n".join(verify_ctx)
    )


def parse_sse_chunks(lines: Iterable[bytes]) -> str:
    parts: list[str] = []
    for raw_line in lines:
        line = raw_line.decode("utf-8", errors="ignore").strip()
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if payload == "[DONE]":
            break
        try:
            obj = json.loads(payload)
            delta = obj["choices"][0]["delta"].get("content", "")
            if delta:
                parts.append(delta)
        except (KeyError, IndexError, ValueError, TypeError):
            continue
    return "".join(parts).strip()


def request_local_patch_draft(
    prompt: str,
    endpoint: str = DEFAULT_ENDPOINT,
    model: str = DEFAULT_MODEL,
    timeout: int = 90,
) -> str:
    url = endpoint.rstrip("/") + "/chat/completions"
    body = json.dumps(
        {
            "model": model,
            "reasoning_effort": "none",
            "temperature": 0.15,
            "stream": True,
            "messages": [
                {
                    "role": "system",
                    "content": "Return a minimal, accurate DRY-RUN unified diff patch only. Do not emit prose.",
                },
                {"role": "user", "content": prompt},
            ],
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer lm-studio",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return parse_sse_chunks(resp)


def main(argv: list[str] | None = None) -> int:
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(
        description="Draft dry-run selector micro-patches from dom_snapshot_diff.json using local LM Studio."
    )
    parser.add_argument(
        "--diff",
        type=Path,
        default=repo_root / "dom_snapshot_diff.json",
        help="Path to dom_snapshot_diff.json produced by verify_cdp.js --healthcheck",
    )
    parser.add_argument("--endpoint", default=DEFAULT_ENDPOINT, help="OpenAI-compatible local endpoint")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Local model ID (default: qwen/qwen3-14b)")
    parser.add_argument("--out", type=Path, default=None, help="Optional file path to save the dry-run diff")
    parser.add_argument(
        "--dry-run-prompt",
        action="store_true",
        help="Print the generated prompt without calling LM Studio (offline smoke check)",
    )
    args = parser.parse_args(argv)

    if not args.diff.is_file():
        print(f"[draft-selector-patch] Diff file not found: {args.diff}", file=sys.stderr)
        return 1

    try:
        diff_data = json.loads(args.diff.read_text(encoding="utf-8-sig"))
    except ValueError as err:
        print(f"[draft-selector-patch] Invalid JSON in {args.diff}: {err}", file=sys.stderr)
        return 1

    if diff_data.get("status") == "ok" or not diff_data.get("failedPages"):
        print("[draft-selector-patch] No mismatches in diff file; nothing to draft.")
        return 0

    prompt = build_patch_prompt(diff_data, repo_root)
    if args.dry_run_prompt:
        print(prompt)
        return 0

    try:
        draft = request_local_patch_draft(prompt, endpoint=args.endpoint, model=args.model)
    except urllib.error.URLError as err:
        print(
            f"[draft-selector-patch] Local LM Studio unreachable at {args.endpoint}: {err}",
            file=sys.stderr,
        )
        return 2

    header = "# DRY-RUN SELECTOR PATCH DRAFT (not applied, never auto-committed)\n"
    output = header + (draft or "# (empty draft)") + "\n"
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(output, encoding="utf-8")
        print(f"[draft-selector-patch] Wrote dry-run patch draft to {args.out}")
    else:
        sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
