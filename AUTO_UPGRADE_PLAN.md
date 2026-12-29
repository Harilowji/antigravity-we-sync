# Antigravity Wallpaper Engine Sync — Auto Upgrade Plan (`agy-auto-upgrade`)

Date: 2026-12-28
Branch: `agy-auto-upgrade`

## Audit Summary
`antigravity-we-sync` provides a Node CDP theme daemon + local Wallpaper Engine media server (`daemon/theme_daemon.js`, `daemon/pkg_parser.js`, `daemon/range.js`), theme payload builder (`scripts/build_payload.py`), and Windows DX11 Wallpaper Engine scene helper (`scripts/activate_we_scene.py`). All 6 baseline tests pass. Auditing uncovered missing HTTP hardening headers/method checks, no safe read-only preview/catalog mode decoupled from CDP shortcut self-healing, and missing automated validation for `themes/themes.json` and catalog/media endpoints.

## Priority Plan

### P0 — HTTP Hardening & Safe Preview Isolation
1. **HTTP Method, Header & Cross-Site Hardening (`daemon/theme_daemon.js`)**:
   - Add `X-Content-Type-Options: nosniff` on all responses, reject unsupported HTTP methods (`405 Method Not Allowed`), and block `Sec-Fetch-Site: cross-site` requests without an allowed `Origin` on `/api/*` and `/`.
   - Add `/favicon.ico` (`204`) and `GET /api/health` + `GET /api/themes` read-only endpoints.
2. **Safe Preview-Only / Isolated Media Server Mode (`daemon/theme_daemon.js`)**:
   - Support `AGY_MEDIA_PORT` (validated `0..65535`), `AGY_MEDIA_CACHE_DIR`, and `AGY_PREVIEW_ONLY=1` (`--preview-only`) to run only the local read-only media/catalog server without writing `daemon.pid`, scanning CDP ports, modifying shortcuts, or closing live Wallpaper Engine slots.
3. **Configurability & Safety in `scripts/activate_we_scene.py`**:
   - Support `AGY_SLOT_STATE_FILE` override rather than hardcoding `~/.gemini/config/skills/antigravity-custom-theme/.agy_slot_state.json`.

### P1 — Theme & Catalog Observability
4. **Theme Catalog Summary Endpoint (`GET /api/themes`)**:
   - Expose structured metadata & palette tokens from `themes/themes.json` (strictly read-only) so users can inspect configured themes cleanly.

### P2 — High-Impact Upgrades & Expanded Tests
5. **Local Workshop & Theme Inspector Dashboard at `/` (`daemon/preview_ui.js`)**:
   - Zero-dependency dark glass Inspector UI served at `/` showing health status, built-in theme palette swatches (`themes/themes.json`), searchable/filterable Wallpaper Engine workshop catalog (`All` / `Video` / `Scene` / `Web`), live thumbnail rendering via `/we/<id>/<file>`, and one-click PKG Scene Manifest inspection (`/api/we/scene-manifest`) — strictly read-only (`0` external CDN requests, safe DOM rendering without `innerHTML` on untrusted data).
6. **Expanded Automated Tests (`tests/daemon.test.mjs`)**:
   - Verify `/`, `/api/health`, `/api/themes`, `/favicon.ico`, `X-Content-Type-Options: nosniff`, `405` rejection, `Sec-Fetch-Site: cross-site` guard, isolated `AGY_WE_WORKSHOP_DIR` catalog scanning + `/we/` asset & HTTP 206 Range serving, and `themes/themes.json` schema integrity.

## Verification Plan
- Run `node --test tests/daemon.test.mjs`, `node --check` on all JS files, and `python -m py_compile` on all Python scripts (`0` failures).
- Start the media server in strict isolated preview mode (`AGY_PREVIEW_ONLY=1`, `AGY_MEDIA_PORT=19222`, mock workshop folder under `D:\Temp\agy-sweep\agy-we-mock` with sample PNG/project.json/scene.pkg — NEVER touching live WE slots or Antigravity CDP!), open `http://127.0.0.1:19222/` in an isolated Chrome window, drive real-screen `/computer-use` interactions (filter tabs, search input, manifest inspector modal/panel, Refresh Catalog, narrow resize), inspect screenshots & DevTools Console (`0` errors).

---

### P3 — Post-Update Resilience & 0-Quota Local Auto-Heal (2026-12-29, Antigravity v2.43.1)
7. **Externalized Persistent Theme State (`daemon/theme_daemon.js`, `scripts/install-win.ps1`)**:
   - Move `theme_config.json`, `codex_theme_config.json`, and `update_state.json` outside both the Antigravity install directory and ephemeral plugin folders into an OS user-data directory (`%APPDATA%\antigravity-we-sync` on Windows, `~/.config/antigravity-we-sync` on Linux, `~/Library/Application Support/antigravity-we-sync` on macOS; overridable via `AGY_STATE_DIR` / `AGY_CONFIG_PATH`), with automatic non-destructive migration from legacy paths.
8. **Startup & Logon Binary-Change Auto-Healer (`daemon/theme_daemon.js --heal-only`, `scripts/install-win.ps1`)**:
   - Detect Antigravity binary path & `FileVersion` changes against `update_state.json` and check `~/.gemini/config/plugins/antigravity-custom-theme-plugin/{plugin.json,sidecars/theme-engine/sidecar.json}` integrity on startup (and via `AntigravityThemeAutoHeal` Windows Logon task).
   - Auto-re-register the native Sidecar manifest and `--remote-debugging-port=0` shortcut flags whenever Antigravity updates or plugin manifests are pruned.
   - Support clean sidecar PID takeover when Antigravity's bundled `agy-node` sidecar launches while a standalone daemon holds `daemon.pid`, preventing `restart_policy: "always"` restart loops.
9. **DOM Healthcheck & 0-Quota Local Selector Patch Drafter (`scripts/verify_cdp.js --healthcheck`, `scripts/draft_selector_patch.py`)**:
   - `node scripts/verify_cdp.js --healthcheck` verifies core v2.43+ selectors, non-zero bounding rects, `--agy-*` CSS variables, seasonal snow overlay coexistence, and zero live blur, emitting compact `dom_snapshot_diff.json` on mismatch.
   - `python scripts/draft_selector_patch.py` reads `dom_snapshot_diff.json` and calls local LM Studio (`http://localhost:1234/v1`, `qwen/qwen3-14b`, `reasoning_effort: "none"`) to draft a **dry-run** selector micro-patch diff without modifying files or auto-committing.
