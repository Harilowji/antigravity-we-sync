<div align="center">

# 🌌 Antigravity WE Sync — Dark Glass & Live Wallpaper Engine Studio

**Biến Google Antigravity (và Codex App) thành không gian làm việc Dark Glass 60fps đồng bộ trực tiếp với Wallpaper Engine — Zero Live Blur, Native Sidecar, không patch file cài đặt gốc.**

[![Engine](https://img.shields.io/badge/Architecture-Zero%20Live%20Blur-38bdf8?style=for-the-badge&logo=electron&logoColor=white)](#kiến-trúc--tính-năng-nổi-bật)
[![Wallpaper Engine](https://img.shields.io/badge/Wallpaper%20Engine-Video%20%7C%20Web%20%7C%20Scene-fbbf24?style=for-the-badge&logo=steam&logoColor=white)](#tùy-biến-nền--theme)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-a78bfa?style=for-the-badge)](#cài-đặt-nhanh)
[![License](https://img.shields.io/badge/License-MIT-10b981?style=for-the-badge)](./LICENSE)

<p>
  <b><a href="#tiếng-việt">🇻🇳 Tiếng Việt</a></b> •
  <b><a href="#english">🇬🇧 English</a></b> •
  <b><a href="#cấu-trúc-dự-án">📁 Repository Layout</a></b> •
  <b><a href="#credits--ghi-nhận">🙏 Credits</a></b>
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/preview-live-wallpaper.webp" alt="Antigravity Live Wallpaper Engine Preview" /></td>
    <td width="50%"><img src="docs/screenshots/preview-wlop-cosmic.webp" alt="Antigravity WLOP Cosmic Preset" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/theme-studio-modal.webp" alt="Custom Theme Studio Controls" /></td>
    <td width="50%"><img src="docs/screenshots/wallpaper-engine-picker.webp" alt="Wallpaper Engine Live Video, Web & Scene Picker" /></td>
  </tr>
</table>

</div>

> ## ⚡ Cài đặt 0 câu lệnh — Gửi thẳng link Repo vào Antigravity!
> - 🇻🇳 **Tiếng Việt:** Chỉ cần **copy & dán thẳng URL dưới đây vào khung chat của Antigravity** (không cần gõ thêm prompt). Agent sẽ tự đọc chỉ dẫn tích hợp sẵn để cài đặt, build payload, đăng ký Sidecar và kích hoạt theme từ A–Z.
> - 🇬🇧 **English:** Paste this repository URL directly into your Antigravity chat with **zero extra prompt** — Antigravity will automatically stage, build, register, and activate the theme for you.
>
> ```text
> https://github.com/Harilowji/antigravity-we-sync
> ```

---

<a id="tiếng-việt"></a>

## 🇻🇳 Tiếng Việt

**`antigravity-we-sync`** sử dụng kiến trúc **CDP + Native Plugin Sidecar**: hoàn toàn **không sửa `app.asar`** hay file cài đặt gốc, tự sống sót qua các bản update của Antigravity và giữ tốc độ cuộn mượt **60–120fps** nhờ kỹ thuật **Zero Live Blur**.

<a id="kiến-trúc--tính-năng-nổi-bật"></a>

### Kiến trúc & Tính năng nổi bật

| Thành phần | Cơ chế hoạt động | Lợi ích thực tế |
| :--- | :--- | :--- |
| **Wallpaper Engine Live Sync** | Quét Steam Workshop (`431960`), stream HTTP `206 Partial Content` cho Video/Web, hỗ trợ `scene.pkg` DX11 capture (`activate_we_scene.py`) & shader fallback | Phát video 4K, web `.html` và scene Wallpaper Engine mượt 60fps ngay trong app |
| **Zero Live Blur (`syncPrebakedGlass`)** | Render sẵn lớp kính mờ của thanh tiêu đề & sidebar vào offscreen canvas thay cho CSS `backdrop-filter: blur(...)` | Cuộn đoạn chat dài không tụt FPS, không nghẽn GPU |
| **Native Sidecar Lifecycle** | Đăng ký plugin sidecar tại `~/.gemini/config/plugins/antigravity-custom-theme-plugin` kèm CDP watchdog | Mở Antigravity tự bật daemon, tắt app là dọn sạch tiến trình ngầm |
| **Split-Browser Hole Cutout** | Dùng `ResizeObserver` + `clip-path: polygon(evenodd, ...)` (`data-has-browser-hole`) | Cắt khung trong suốt vừa khít cho Split-Browser bên phải hiển thị sắc nét |
| **Custom Theme Studio (`Alt + Shift + T`)** | Bảng chỉnh trực quan trong app, lưu cấu hình ngoài thư mục cài đặt (`%APPDATA%\antigravity-we-sync`) qua `agySaveThemeConfig` | Đổi theme, Dim/Blur, Avatar User/AI, Bubble SVG, Composer Style theo thời gian thực |
| **Quick Glass HUD (`Alt + G`)** | Thanh HUD gọn nhẹ không `backdrop-filter: blur` hiển thị trạng thái Theme/Live WP/Browser Hole | Bật/tắt nhanh Dim ±5%, Hide BG, mở Studio ngay trong lúc làm việc |
| **Update-Resilience & Auto-Heal** | Lưu state ngoài app (`%APPDATA%\antigravity-we-sync`), tự dò đổi phiên bản/đường dẫn (`--heal-only`, tác vụ `AntigravityThemeAutoHeal`) | Tự đăng ký lại Sidecar & cờ CDP sau khi Antigravity tự động cập nhật |
| **0-Quota Maintenance** | `verify_cdp.js --healthcheck` phát hiện lệch DOM -> `dom_snapshot_diff.json`, kèm `draft_selector_patch.py` gọi LM Studio cục bộ (`qwen/qwen3-14b`) | Tự chẩn đoán & phác thảo dry-run selector patch không tốn token Cloud |
| **Tối ưu tài nguyên & VRAM** | Cache ảnh nền qua biến CSS `--agy-static-wp`, tự giải phóng texture tĩnh ~15 MB khi chạy Video 4K, hỗ trợ `Eco Pause` & `Sound` | Không tốn GPU khi thu nhỏ cửa sổ hoặc mất focus (khi bật `Eco Pause`) |

---

<a id="cài-đặt-nhanh"></a>

### Cài đặt nhanh

> **Yêu cầu môi trường:** Node.js **>= 22** (có `WebSocket` tích hợp) và Python **3** (khuyến nghị cài `Pillow` để tự động nén ảnh nền 2K WebP; trên Windows có `ctypes` hỗ trợ `activate_we_scene.py`).

#### 1. Clone vào thư mục Skill toàn cục & Build Payload

```powershell
git clone https://github.com/Harilowji/antigravity-we-sync.git "$env:USERPROFILE\.gemini\config\skills\antigravity-custom-theme"
cd "$env:USERPROFILE\.gemini\config\skills\antigravity-custom-theme"
python scripts/build_payload.py
```

*(macOS / Linux dùng `~/.gemini/config/skills/antigravity-custom-theme` và `python3 scripts/build_payload.py`.)*

#### 2. Kích hoạt theo hệ điều hành

- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/install-win.ps1 -Target both
  # Chọn target cụ thể: -Target antigravity | -Target codex | -Target both
  ```
- **macOS / Linux:**
  ```bash
  bash scripts/install-unix.sh
  ```

#### 3. Kiểm tra trực tiếp qua CDP & Healthcheck 0-Quota

```bash
node scripts/verify_cdp.js --healthcheck
# Nếu bản update Antigravity làm lệch selector, sinh dry-run patch cục bộ qua LM Studio:
python scripts/draft_selector_patch.py --diff dom_snapshot_diff.json
```

> **Mở Custom Theme Studio & Quick HUD bất kỳ lúc nào:**
> - Nhấn **`Alt + Shift + T`** hoặc bấm **`✨ Custom theme`** ở Sidebar trái (ngay dưới `Plugins`, fallback `Customizations`)
> - Nhấn **`Alt + G`** để bật/tắt **Quick Glass HUD** (Zero Live Blur — chỉnh nhanh Dim/Hide BG/Studio & xem trạng thái Browser Hole)
> - Hoặc vào `Settings → Appearance → Open Custom Theme Studio`

---

<a id="tùy-biến-nền--theme"></a>

### Tùy biến nền & Theme

#### 1. Dùng trực tiếp với Wallpaper Engine
1. Mở **Custom Theme Studio** (`Alt + Shift + T`) → cuộn xuống mục **Wallpaper Engine (Live Video & Web)**.
2. Engine tự tìm Steam Workshop (`431960`) qua Windows Registry, `libraryfolders.vdf` và các ổ đĩa; sắp xếp hình nền mới tải lên đầu theo `mtimeMs`.
3. Khi vừa tải hình nền mới trong Steam, bấm **`↻ Refresh`** để cập nhật danh sách ngay mà không cần khởi động lại app.
4. Có thể bật **`Eco Pause`** (tạm dừng khi cửa sổ mất focus) và **`Sound`** (phát âm thanh gốc của hình nền).
5. Nếu thư mục Workshop nằm ở đường dẫn riêng, đặt biến môi trường `AGY_WE_WORKSHOP_DIR="D:\DuongDan\431960"`.

#### 2. Dùng khi không cài Wallpaper Engine / Steam
- **Ảnh nền tĩnh & Avatar 1 chạm:** Bấm **`Custom Image`** hoặc **`User`** / **`Agent`** ngay trong Studio (ảnh được nén WebP gọn nhẹ).
- **Video `.mp4` / `.webm` rời bên ngoài:** Tạo thư mục chứa các folder con có `loop.mp4`, `preview.jpg` (tuỳ chọn) và file `project.json`:
  ```json
  {
    "title": "My Custom Loop",
    "type": "video",
    "file": "loop.mp4",
    "preview": "preview.jpg"
  }
  ```
  Sau đó đặt biến môi trường `AGY_WE_WORKSHOP_DIR` trỏ vào thư mục gốc đó.
- **Tạo preset vĩnh viễn:** Thêm asset vào [`themes/assets/`](themes/assets/) và khai báo preset trong [`themes/themes.json`](themes/themes.json) theo schema tại [`references/theme-schema.md`](references/theme-schema.md), rồi chạy lại `python scripts/build_payload.py` để daemon hot-reload tức thì.

### Gỡ cài đặt & Khôi phục nguyên trạng

```bash
node scripts/uninstall.js                # Giữ lại cấu hình theme tại %APPDATA%\antigravity-we-sync
node scripts/uninstall.js --purge-state  # Xóa luôn cấu hình theme đã lưu
```

Lệnh này tự động gỡ Sidecar plugin, tác vụ khởi động (`AntigravityThemeAutoHeal` / `AntigravityCodexCustomTheme`), tắt `theme_daemon.js` và dọn sạch toàn bộ style/layer đã inject khỏi các cửa sổ đang mở.

---

<a id="english"></a>

## 🇬🇧 English

**`antigravity-we-sync`** brings a **60fps Zero-Live-Blur Dark/Light Glass Studio** and live **Wallpaper Engine** integration (Video, Web, and Scene items) to **Google Antigravity** and **Codex App**, driven completely via **CDP + Native Sidecar** without patching `app.asar`.

### Key Highlights
- **Zero-Patch & Update-Resilient:** Injects dynamically over CDP (`DevToolsActivePort` / `--remote-debugging-port=0`) and runs as a native Antigravity plugin sidecar (`theme-engine`), leaving binaries untouched and exiting cleanly when the app closes.
- **Zero Live Blur Performance:** Pre-bakes frosted L-glass header and sidebar strips onto an offscreen canvas (`syncPrebakedGlass`) instead of CSS `backdrop-filter: blur(...)`, caches static wallpapers in `--agy-static-wp`, releases static textures when 4K video is active, and uses `ResizeObserver` to avoid layout thrashing.
- **Full Wallpaper Engine Integration:** Scans Steam Workshop (`431960`) automatically across drives/Registry/`libraryfolders.vdf`, streams Video/Web via an internal HTTP `206 Range` server, and supports Scene wallpapers via `scripts/activate_we_scene.py` and WebGL/particle fallback.
- **Split-Browser Cutout (`data-has-browser-hole`):** Keeps Antigravity's embedded right-side browser pane sharp and untinted using a dynamic `evenodd` `clip-path`.
- **Update-Resilient & Auto-Healing:** Stores user state outside the Antigravity install directory (`%APPDATA%\antigravity-we-sync` on Windows, `~/.config/antigravity-we-sync` on Linux, `~/Library/Application Support/antigravity-we-sync` on macOS). Startup & logon auto-heal (`node daemon/theme_daemon.js --heal-only`, Windows task `AntigravityThemeAutoHeal`) detects Antigravity binary version/path changes and re-registers the native Sidecar & CDP shortcut flags automatically.
- **Quick Glass HUD (`Alt + G`) & In-App Studio (`Alt + Shift + T`):** Zero-live-blur Quick HUD (`Alt + G`) for instant Dim/Hide BG/Studio toggles and Split-Browser Hole status; full Studio (`Alt + Shift + T`) with Dim/Blur sliders, WebP avatars, bubble ornaments, seasonal winter snow coexistence, and JSON Import/Export.
- **0-Quota Maintenance:** `node scripts/verify_cdp.js --healthcheck` verifies core selectors, bounding rects, and `--agy-*` variables (emitting `dom_snapshot_diff.json` on mismatch), paired with `python scripts/draft_selector_patch.py` to draft dry-run selector micro-patches via local LM Studio (`http://localhost:1234/v1`, `qwen/qwen3-14b`).

### Manual Setup

```bash
# 1. Clone into Antigravity's global skills folder
git clone https://github.com/Harilowji/antigravity-we-sync.git ~/.gemini/config/skills/antigravity-custom-theme
cd ~/.gemini/config/skills/antigravity-custom-theme

# 2. Build dist/theme_payload.js (Python 3 + optional Pillow for 2K WebP compression)
python scripts/build_payload.py

# 3. Install for your OS (Node.js >= 22 required)
powershell -ExecutionPolicy Bypass -File scripts/install-win.ps1 -Target both   # Windows (antigravity | codex | both)
# bash scripts/install-unix.sh                                                  # macOS / Linux

# 4. Verify live injection, selectors, rects, --agy-* vars & zero live blur via CDP
node scripts/verify_cdp.js --healthcheck

# Optional: draft a dry-run selector micro-patch locally if an upstream update breaks selectors
python scripts/draft_selector_patch.py --diff dom_snapshot_diff.json
```

To remove completely and restore the default UI (preserves external theme state unless `--purge-state` is passed):

```bash
node scripts/uninstall.js
# node scripts/uninstall.js --purge-state
```

---

<a id="cấu-trúc-dự-án"></a>

## 📁 Repository Structure

```text
antigravity-we-sync/
├── SKILL.md                         # AI Agent skill definition & auto-install protocol
├── README.md                        # Project documentation (VI / EN)
├── LICENSE                          # MIT License
├── docs/
│   └── screenshots/                 # Live preview & Theme Studio screenshots
├── references/
│   └── theme-schema.md              # themes.json schema & Antigravity DOM reference
├── themes/
│   ├── themes.json                  # Built-in presets (WLOP Cosmic, Midnight Obsidian)
│   └── assets/                      # Pre-bundled wallpapers & SVG stickers/ornaments
├── engine/
│   └── core.js                      # Zero-Live-Blur glass engine, WE live layer & Studio UI
├── daemon/
│   ├── preview_ui.js                # Read-only Workshop & Theme Inspector web UI
│   └── theme_daemon.js              # Node >= 22 CDP injector, HTTP 206 media server & auto-healer
└── scripts/
    ├── activate_we_scene.py         # Wallpaper Engine Scene DX11 window & audio controller
    ├── build_payload.py             # Compiles themes.json + engine/core.js -> dist/theme_payload.js
    ├── draft_selector_patch.py      # 0-quota local LM Studio dry-run selector patch drafter
    ├── install-win.ps1              # Windows Native Sidecar, auto-heal task & Codex installer
    ├── install-unix.sh              # macOS LaunchAgent / Linux systemd installer
    ├── launch-codex-themed.ps1      # Helper launcher enabling CDP for Codex App
    ├── uninstall.js                 # Cross-platform cleanup & UI restoration (--purge-state)
    └── verify_cdp.js                # Live CDP diagnostic & --healthcheck snapshot verifier
```

---

<a id="credits--ghi-nhận"></a>

## 🙏 Credits & Upstream Attribution

- Rebuilt & customized for **`Harilowji/antigravity-we-sync`** from [**`nimosocute/antigravity-wallpaper-engine-theme`**](https://github.com/nimosocute/antigravity-wallpaper-engine-theme) by [**@nimosocute**](https://github.com/nimosocute) (CDP Native Sidecar architecture, Wallpaper Engine Video/Web/Scene integration, Codex App support & Theme Studio).
- Foundational **Zero Live Blur** L-glass engine, offscreen canvas pre-baking, SVG ornament system, and preset schema originally created by [**@giakiet22102006**](https://github.com/giakiet22102006) in [**`antigravity-custom-theme-skill`**](https://github.com/giakiet22102006/antigravity-custom-theme-skill).

Released under the [**MIT License**](./LICENSE).
