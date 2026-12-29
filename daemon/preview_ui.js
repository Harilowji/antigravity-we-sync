'use strict';

function renderPreviewHtml() {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antigravity WE-Sync — Workshop & Theme Inspector</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #070b14;
      --card: rgba(13, 21, 38, 0.90);
      --border: rgba(56, 189, 248, 0.24);
      --text: #f8fafc;
      --muted: #94a3b8;
      --primary: #fbbf24;
      --secondary: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      background:
        radial-gradient(circle at 80% 10%, rgba(251, 191, 36, 0.14), transparent 40%),
        radial-gradient(circle at 15% 85%, rgba(56, 189, 248, 0.14), transparent 45%),
        var(--bg);
      color: var(--text);
      min-height: 100vh;
      padding: 20px;
    }
    .wrap { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      padding: 16px 20px; border-radius: 14px; background: var(--card); border: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand h1 { margin: 0; font-size: 18px; font-weight: 700; }
    .badge {
      padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700;
      background: rgba(56, 189, 248, 0.15); color: var(--secondary); border: 1px solid rgba(56, 189, 248, 0.35);
    }
    .pill {
      display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px;
      border-radius: 999px; font-size: 12px; background: rgba(255,255,255,0.05); border: 1px solid var(--border);
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px rgba(34,197,94,0.75); }
    .card {
      padding: 16px 18px; border-radius: 14px; background: var(--card); border: 1px solid var(--border);
      display: flex; flex-direction: column; gap: 12px;
    }
    .card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .card h2 { margin: 0; font-size: 13.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .themes-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .theme-tile {
      padding: 12px 14px; border-radius: 11px; background: rgba(8, 14, 28, 0.8); border: 1px solid rgba(255,255,255,0.1);
      display: flex; flex-direction: column; gap: 8px;
    }
    .theme-tile strong { font-size: 14px; }
    .theme-tile small { color: var(--muted); font-size: 12px; }
    .swatches { display: flex; align-items: center; gap: 8px; }
    .swatch { width: 22px; height: 22px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.22); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .search {
      flex: 1; min-width: 200px; padding: 8px 12px; border-radius: 9px;
      border: 1px solid var(--border); background: rgba(5, 10, 22, 0.8); color: var(--text); font-size: 13px;
    }
    .search:focus { outline: none; border-color: var(--primary); }
    button {
      padding: 7px 12px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.16);
      background: rgba(255,255,255,0.06); color: var(--text); font-size: 12px; font-weight: 600; cursor: pointer;
    }
    button:hover { background: rgba(255,255,255,0.13); }
    button.active { background: rgba(251, 191, 36, 0.2); border-color: rgba(251, 191, 36, 0.55); color: #fef3c7; }
    .catalog-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
    .item-card {
      border-radius: 11px; overflow: hidden; background: rgba(6, 11, 22, 0.88); border: 1px solid rgba(255,255,255,0.1);
      display: flex; flex-direction: column;
    }
    .thumb {
      aspect-ratio: 16 / 9; background: #050811; display: grid; place-items: center; overflow: hidden;
    }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .item-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    .item-title { font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .item-meta { font-size: 11.5px; color: var(--muted); }
    .tag-row { display: flex; flex-wrap: wrap; gap: 4px; }
    .tag {
      font-size: 10.5px; padding: 2px 6px; border-radius: 999px;
      background: rgba(56, 189, 248, 0.12); color: #bae6fd;
    }
    .empty {
      padding: 24px; text-align: center; color: var(--muted); font-size: 13px;
      border: 1px dashed rgba(255,255,255,0.16); border-radius: 11px;
    }
    .manifest-wrap {
      display: none; flex-direction: column; gap: 8px; padding: 12px; border-radius: 10px;
      background: #050811; border: 1px solid var(--border);
    }
    .manifest-wrap.visible { display: flex; }
    .manifest-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .manifest-title { font-size: 12px; font-weight: 700; color: var(--secondary); }
    .manifest-box {
      margin: 0; font-family: Consolas, monospace; font-size: 12px; color: #cbd5e1; white-space: pre-wrap;
      max-height: 260px; overflow-y: auto;
    }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="topbar">
      <div class="brand">
        <h1>Antigravity WE-Sync Inspector</h1>
        <span class="badge">Read-Only Preview</span>
      </div>
      <div class="pill" id="healthPill" aria-live="polite">
        <span class="dot"></span>
        <span id="healthText">Loading health...</span>
      </div>
      <button type="button" id="btnRefresh">Refresh Catalog</button>
    </header>

    <section class="card">
      <div class="card-head">
        <h2>Built-In Theme Presets</h2>
        <span id="themeCount" style="font-size:12px;color:var(--muted);">—</span>
      </div>
      <div class="themes-grid" id="themesGrid"></div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Wallpaper Engine Workshop Catalog</h2>
        <span id="catalogCount" style="font-size:12px;color:var(--muted);">0 items</span>
      </div>
      <div class="toolbar">
        <input type="search" id="searchInput" class="search" placeholder="Search wallpapers by title, author, or tag..." aria-label="Search wallpapers" />
        <button type="button" class="filter-btn active" data-filter="all">All</button>
        <button type="button" class="filter-btn" data-filter="scene">Scene</button>
        <button type="button" class="filter-btn" data-filter="video">Video</button>
        <button type="button" class="filter-btn" data-filter="web">Web</button>
      </div>
      <div class="manifest-wrap" id="manifestWrap" aria-live="polite">
        <div class="manifest-head">
          <span class="manifest-title" id="manifestTitle">Scene Manifest</span>
          <button type="button" id="btnCloseManifest" aria-label="Close Scene Manifest">✕ Close</button>
        </div>
        <pre class="manifest-box" id="manifestBox"></pre>
      </div>
      <div class="catalog-grid" id="catalogGrid"></div>
    </section>
  </main>

  <script>
    (function () {
      "use strict";
      let allItems = [];
      let activeFilter = "all";

      const healthText = document.getElementById("healthText");
      const themesGrid = document.getElementById("themesGrid");
      const themeCount = document.getElementById("themeCount");
      const catalogGrid = document.getElementById("catalogGrid");
      const catalogCount = document.getElementById("catalogCount");
      const searchInput = document.getElementById("searchInput");
      const manifestWrap = document.getElementById("manifestWrap");
      const manifestTitle = document.getElementById("manifestTitle");
      const manifestBox = document.getElementById("manifestBox");
      const btnCloseManifest = document.getElementById("btnCloseManifest");
      if (btnCloseManifest) {
        btnCloseManifest.addEventListener("click", function () {
          manifestWrap.className = "manifest-wrap";
        });
      }

      function renderThemes(themes) {
        themesGrid.textContent = "";
        themeCount.textContent = themes.length + " theme(s)";
        themes.forEach(function (t) {
          const card = document.createElement("div");
          card.className = "theme-tile";
          const title = document.createElement("strong");
          title.textContent = t.name;
          const concept = document.createElement("small");
          concept.textContent = t.concept || "Custom theme";
          const swatches = document.createElement("div");
          swatches.className = "swatches";
          [t.primary, t.secondary].filter(Boolean).forEach(function (hex) {
            const s = document.createElement("span");
            s.className = "swatch";
            s.style.background = hex;
            s.title = hex;
            swatches.appendChild(s);
          });
          const modeLabel = document.createElement("small");
          modeLabel.textContent = t.hasWallpaper ? "Wallpaper + Glass" : "Pure CSS Gradient";
          swatches.appendChild(modeLabel);
          card.appendChild(title);
          card.appendChild(concept);
          card.appendChild(swatches);
          themesGrid.appendChild(card);
        });
      }

      async function inspectManifest(item) {
        manifestWrap.className = "manifest-wrap visible";
        manifestTitle.textContent = "Scene Manifest [" + item.id + " — " + item.title + "]";
        manifestBox.textContent = "Inspecting scene manifest...";
        try {
          const res = await fetch("/api/we/scene-manifest?id=" + encodeURIComponent(item.id), { cache: "no-store" });
          const data = await res.json();
          manifestBox.textContent = JSON.stringify(data, null, 2);
        } catch (err) {
          manifestBox.textContent = "Failed to inspect manifest: " + err.message;
        }
      }

      function renderCatalog() {
        const q = searchInput.value.trim().toLowerCase();
        const filtered = allItems.filter(function (item) {
          const cat = (item.category || item.type || "").toLowerCase();
          if (activeFilter !== "all" && !cat.includes(activeFilter)) return false;
          if (!q) return true;
          const hay = [item.title, item.author, item.id, (item.tags || []).join(" ")].join(" ").toLowerCase();
          return hay.includes(q);
        });

        catalogCount.textContent = filtered.length + " / " + allItems.length + " items";
        catalogGrid.textContent = "";

        if (filtered.length === 0) {
          const empty = document.createElement("div");
          empty.className = "empty";
          empty.textContent = allItems.length === 0
            ? "No Wallpaper Engine workshop items found in configured directory."
            : "No wallpapers match your current search or filter.";
          catalogGrid.appendChild(empty);
          return;
        }

        filtered.forEach(function (item) {
          const card = document.createElement("article");
          card.className = "item-card";

          const thumb = document.createElement("div");
          thumb.className = "thumb";
          if (item.previewFile) {
            const img = document.createElement("img");
            img.src = "/we/" + encodeURIComponent(item.id) + "/" + item.previewFile.split("/").map(encodeURIComponent).join("/");
            img.alt = item.title;
            thumb.appendChild(img);
          } else {
            const ph = document.createElement("span");
            ph.style.color = "#64748b";
            ph.style.fontSize = "12px";
            ph.textContent = (item.category || item.type || "scene").toUpperCase();
            thumb.appendChild(ph);
          }

          const body = document.createElement("div");
          body.className = "item-body";
          const title = document.createElement("div");
          title.className = "item-title";
          title.textContent = item.title;
          const meta = document.createElement("div");
          meta.className = "item-meta";
          meta.textContent = item.author + " • " + item.resolution + " • " + item.sizeMb;

          const tags = document.createElement("div");
          tags.className = "tag-row";
          const catTag = document.createElement("span");
          catTag.className = "tag";
          catTag.textContent = item.category || item.type;
          tags.appendChild(catTag);
          (item.tags || []).slice(0, 2).forEach(function (tg) {
            const el = document.createElement("span");
            el.className = "tag";
            el.textContent = tg;
            tags.appendChild(el);
          });

          body.appendChild(title);
          body.appendChild(meta);
          body.appendChild(tags);

          if ((item.category || "").includes("scene")) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = "Inspect PKG Manifest";
            btn.setAttribute("aria-label", "Inspect PKG Manifest for " + item.title);
            btn.addEventListener("click", function () { inspectManifest(item); });
            body.appendChild(btn);
          }

          card.appendChild(thumb);
          card.appendChild(body);
          catalogGrid.appendChild(card);
        });
      }

      async function loadAll(forceRefresh) {
        try {
          const [healthRes, themesRes, listRes] = await Promise.all([
            fetch("/api/health", { cache: "no-store" }),
            fetch("/api/themes", { cache: "no-store" }),
            fetch("/api/we/list" + (forceRefresh ? "?refresh=1" : ""), { cache: "no-store" })
          ]);
          const health = await healthRes.json();
          const themes = await themesRes.json();
          const catalog = await listRes.json();

          healthText.textContent = "Media Server OK • " + (health.previewOnly ? "Preview-Only" : "Daemon") + " • " + (catalog.items ? catalog.items.length : 0) + " workshop item(s)";
          renderThemes(themes.themes || []);
          allItems = catalog.items || [];
          renderCatalog();
        } catch (err) {
          healthText.textContent = "Error: " + err.message;
        }
      }

      searchInput.addEventListener("input", renderCatalog);
      document.querySelectorAll(".filter-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          document.querySelectorAll(".filter-btn").forEach(function (b) { b.classList.remove("active"); });
          btn.classList.add("active");
          activeFilter = btn.getAttribute("data-filter") || "all";
          renderCatalog();
        });
      });
      document.getElementById("btnRefresh").addEventListener("click", function () {
        manifestWrap.className = "manifest-wrap";
        loadAll(true);
      });

      loadAll(false);
    })();
  </script>
</body>
</html>`;
}

module.exports = { renderPreviewHtml };
