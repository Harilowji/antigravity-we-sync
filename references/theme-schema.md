# `themes/themes.json` Schema & Antigravity DOM Reference

`themes/themes.json` is a JSON object keyed by display preset name (e.g. `"WLOP Cosmic"`, `"Midnight Obsidian"`). The first entry becomes the default fallback theme when no `theme_config.json` selection is stored.

## Preset Fields

| Key | Type | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `concept` | string | Yes | Short subtitle shown in the theme selector modal |
| `primary` | hex/css color | Yes | Primary accent color (composer focus border, active highlights, accents) |
| `secondary` | hex/css color | Yes | Secondary accent color (paired gradient highlight) |
| `glow` | rgba string | Yes | Primary ambient glow behind active composer / bubbles |
| `secondaryGlow` | rgba string | Yes | Secondary ambient glow |
| `bg` | css background | Yes | User chat bubble gradient/background |
| `frameBg` | css background | Yes | Border/frame gradient around user message / composer frame |
| `textColor` | hex string | Yes | Foreground text inside user bubble (`#f8fafc` recommended) |
| `borderColor` | rgba string | Yes | Subtle border color for composer & interactive cards |
| `innerBorder` | css border | Yes | Inner border shorthand for cards/frames |
| `clearBackdrop` | boolean | Yes | Removes heavy default opaque panels so wallpaper / pureBg breathes |
| `overlayRgb` | `"R, G, B"` | Yes | Base RGB triplet for wallpaper tint/scrim and unified glass overlay |
| `bgPosition` | css background-position | Optional | Focal point alignment (`"center center"`, `"center 20%"`, etc.) |
| `pureBg` | css background | Optional | Pure-CSS multi-layer gradient used when `wallpaper` is `""` |
| `wallpaper` | string | Yes | Relative asset path (`"assets/foo.webp"`), `data:` URI, or `""` for CSS-only |
| `sidebarBg` | rgba string | Yes | Left navigation rail tint |
| `sidebarBlur` | string | Optional | Passed only to offscreen pre-baked texture sampler (`syncPrebakedGlass`) — never applied as live CSS `backdrop-filter` |
| `sidebarHoverBg` | rgba string | Yes | Hover highlight on sidebar conversation rows |
| `sidebarEnhanceText` | boolean | Optional | Adds crisp text-shadow contrast boost on bright/detailed wallpapers |
| `aiCardBg` | rgba string | Yes | Scrim over AI response cards & markdown panels |
| `aiCardBorder` | rgba string | Yes | Border tint for AI response cards |
| `headerBg` | rgba string | Yes | Top bar tint matching the L-shaped unified glass frame |
| `headerBlur` | string | Optional | Pre-bake blur hint for top header glass |
| `headerBorder` | rgba string | Yes | Bottom hairline border of the top bar |
| `unifiedGlass` | boolean | Yes | Enables seamless unified L-glass spanning sidebar + top header |
| `btnBg` | rgba string | Yes | Composer pill/button dark surface (`rgba(15, 30, 58, 0.56)` etc.) |
| `inputGlassBg` | rgba string | Yes | Composer glass backdrop |
| `inputCardBg` | css background | Yes | Composer container gradient |
| `modalBg` | rgba string | Yes | Settings modal surface (`rgba(..., 0.96)` keeps text razor sharp) |
| `modalHeaderBg` | rgba string | Yes | Settings modal header gradient/color |
| `cardBg` | rgba string | Yes | Theme card background inside settings modal |
| `cardSelectedBg` | rgba string | Yes | Active theme card background inside settings modal |
| `isOrnament` | boolean | Optional | True when decorative SVG flourishes (`cornerSvg` / `sticker`) are used |
| `cornerSvg` | string | Optional | Asset path (`"assets/corner.svg"`) or `data:image/svg+xml,...` for corner badges |
| `sticker` | string | Optional | Asset path (`"assets/ornament.svg"`) or `data:image/svg+xml,...` above composer |
| `stickerW`, `stickerH` | number | Optional | Rendered px width & height for `sticker` |
| `stickerTop`, `stickerRight` | number | Optional | Offset px above/right of the composer box |
| `userAvatar` | string | Optional | Circular avatar (`assets/...` or `data:`) rendered next to `[data-testid="user-message"]` |
| `agentAvatar` | string | Optional | Circular avatar (`assets/...` or `data:`) rendered top-left of `[data-testid="agent-response"]` |
| `isLight` | boolean | Optional | Enables Light Mode Glass typography (`#0f172a` ink, frosted light pills, dark window controls) |
| `uiTextColor`, `uiMutedColor` | css color | Optional | Override header/sidebar/body primary and muted ink (defaults adapt to `isLight`) |
| `pillBg`, `pillHoverBg`, `pillTextColor`, `pillBorder` | css color | Optional | Custom styling for composer strip pills (`No Project`, `Local Checkout`, branch trigger) |

## Asset Resolution (`scripts/build_payload.py`)

When compiling `dist/theme_payload.js`:
- Values under `wallpaper`, `sticker`, `cornerSvg`, `userAvatar`, and `agentAvatar` that point to local paths (relative to `themes/`) are inlined into `data:` URIs.
- `.svg` files become URL-encoded `data:image/svg+xml,...`.
- Raster images (`.png`, `.jpg`, `.jpeg`, `.webp`) are resized down to max `2560px` (`256px` for `userAvatar`/`agentAvatar`) and converted to WebP (`quality=88`) when Pillow is installed, keeping payload size ~200–600 KB.
- Leave `wallpaper` as `""` and supply `pureBg` for zero-image gradient presets (e.g. `Midnight Obsidian`).

## Antigravity UI Targets Handled by `engine/core.js` (v2.43+)

- **Root Shell & Split Layout:** `.agy-shell`, `[data-testid="sidebar-split"]`, `[data-testid="aux-pane-split"]`, and `[class*="@container/titlebar"]` receive wallpaper/pureBg framing with `data-agy-hole-active="1"` + `clip-path: polygon(evenodd, ...)` whenever Antigravity opens the split embedded browser (`body[data-has-browser-hole="true"]`).
- **Pre-baked Glass:** Offscreen canvas generates blurred sidebar/header strips only when theme/wallpaper/dimensions change (`syncPrebakedGlass`), avoiding per-frame `backdrop-filter: blur(...)` scroll jank.
- **Composer, Top Strip Pills & Native Seasonal Overlays:**
  - `.surface-composer` wraps `.surface-composer-card` and (on Welcome screen) the top selector strip (`[data-testid="location-selector-trigger"]`, `[data-testid="project-selector-trigger"]`, `[data-testid="branch-pill-trigger"]`, legacy `[aria-label="Select Environment"]`). When top pills are present, `.surface-composer` switches to translucent Dark Glass (`:has(...)`) so pills remain high-contrast without gradient flood.
  - When Antigravity's native winter snow effect (`[data-testid="holiday-snow-overlay"]` / `[data-testid="holiday-frost-overlay"]`) is active, `.surface-composer:has([data-testid="holiday-snow-overlay"])::before` automatically suppresses overlapping SVG ornaments and keeps `[data-testid="holiday-frost-dismiss-button"]` styled and clickable.
- **Markdown Table Scrollbars:** `[data-testid="agent-response"] .md-table-host > div.overflow-x-auto` (alongside legacy `.md-table-scroll`) preserves visible horizontal scrollbars on wide tables.
- **Settings Entry, Quick HUD & External Persistence:**
  - Sidebar trigger `#agy-custom-theme-sidebar-btn` injects into `[data-testid="sidebar-navigation-items"]` after `[data-testid="plugins-button"]` (with legacy `Customizations` fallback) and opens **Custom Theme Studio** (`Alt + Shift + T`).
  - Quick Glass & Cutout HUD (`#agy-glass-hud`) toggles via **`Alt + G`** (zero live blur) for instant Dim +/-, Backdrop toggle, and Split-Browser Hole status.
  - Preferences persist outside Antigravity's install directory (`%APPDATA%\antigravity-we-sync\theme_config.json` on Windows, `~/.config/antigravity-we-sync/theme_config.json` on Linux, `~/Library/Application Support/antigravity-we-sync/theme_config.json` on macOS; overridable via `AGY_STATE_DIR` / `AGY_CONFIG_PATH`) via CDP binding `agySaveThemeConfig`.
