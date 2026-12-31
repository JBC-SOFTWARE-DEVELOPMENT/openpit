/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */

export const HUB_PORTAL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OpenLaps Hub — Federated Global Leaderboards</title>
  <style>
    :root {
      --bg: #080a0f;
      --bg-elev: #0f131b;
      --card: #141925;
      --card-2: #1a2130;
      --border: #242d40;
      --text: #eef2f8;
      --muted: #8b97ad;
      --red: #ff3b30;
      --red-dim: rgba(255, 59, 48, 0.16);
      --cyan: #22d3ee;
      --green: #10b981;
      --amber: #f59e0b;
      --radius: 12px;
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background:
        radial-gradient(900px 420px at 88% -80px, rgba(255, 59, 48, 0.14), transparent 60%),
        radial-gradient(700px 360px at 8% -40px, rgba(34, 211, 238, 0.10), transparent 60%),
        var(--bg);
      color: var(--text);
      font-family: var(--font);
      line-height: 1.45;
      min-height: 100vh;
    }
    header {
      border-bottom: 1px solid var(--border);
      background: rgba(8, 10, 15, 0.88);
      backdrop-filter: blur(12px);
      position: sticky;
      top: 0;
      z-index: 20;
    }
    .header-inner {
      max-width: 1240px;
      margin: 0 auto;
      padding: 14px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-mark {
      width: 34px;
      height: 34px;
      border-radius: 9px;
      background: linear-gradient(135deg, var(--red), #ff7a18);
      display: grid;
      place-items: center;
      font-weight: 900;
      letter-spacing: -0.04em;
      font-size: 14px;
      box-shadow: 0 0 22px rgba(255, 59, 48, 0.32);
    }
    .brand h1 {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .brand-sub {
      font-size: 12px;
      color: var(--muted);
    }
    .zero-pii-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--green);
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(16, 185, 129, 0.3);
    }
    nav {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      max-width: 1240px;
      margin: 0 auto;
      padding: 0 20px 12px;
    }
    .tab-btn {
      appearance: none;
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted);
      padding: 8px 13px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s, color 0.15s, border-color 0.15s;
    }
    .tab-btn:hover { color: var(--text); background: var(--card); }
    .tab-btn.active {
      color: var(--text);
      background: var(--red-dim);
      border-color: rgba(255, 59, 48, 0.45);
    }
    main {
      max-width: 1240px;
      margin: 0 auto;
      padding: 24px 20px 64px;
    }
    .panel { display: none; }
    .panel.active { display: block; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 18px;
      margin-bottom: 18px;
    }
    .card-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }
    .card h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 0.01em;
    }
    .card h3 {
      margin: 0 0 10px;
      font-size: 14px;
      font-weight: 700;
      color: var(--text);
    }
    .grid-2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 16px;
    }
    .venue-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 14px;
    }
    .venue-card {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-left: 4px solid var(--cyan);
      border-radius: 10px;
      padding: 14px;
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: flex-end;
      margin-bottom: 14px;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 130px;
    }
    .field label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    input, select {
      background: var(--bg-elev);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 10px;
      font-size: 13px;
      font-family: inherit;
    }
    input:focus, select:focus {
      outline: none;
      border-color: var(--cyan);
    }
    .checkbox-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: var(--text);
      padding: 7px 0;
      cursor: pointer;
    }
    .btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--card-2);
      color: var(--text);
      padding: 8px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn:hover { border-color: var(--muted); }
    .btn-primary {
      background: var(--red);
      border-color: var(--red);
      color: #fff;
    }
    .btn-primary:hover { filter: brightness(1.08); border-color: var(--red); }
    .btn-good {
      background: rgba(16, 185, 129, 0.16);
      border-color: rgba(16, 185, 129, 0.5);
      color: var(--green);
    }
    .btn-danger {
      background: rgba(255, 59, 48, 0.14);
      border-color: rgba(255, 59, 48, 0.45);
      color: #ff7066;
    }
    .table-wrap { overflow-x: auto; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      text-align: left;
      padding: 10px 10px;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    th {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }
    td.num, th.num {
      text-align: right;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
    }
    .lap-time {
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-weight: 700;
      color: var(--cyan);
    }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      margin-right: 4px;
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .badge-green { color: var(--green); border-color: rgba(16, 185, 129, 0.45); background: rgba(16, 185, 129, 0.1); }
    .badge-cyan { color: var(--cyan); border-color: rgba(34, 211, 238, 0.45); background: rgba(34, 211, 238, 0.1); }
    .badge-amber { color: var(--amber); border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.1); }
    .badge-red { color: #ff7066; border-color: rgba(255, 59, 48, 0.45); background: rgba(255, 59, 48, 0.1); }
    .dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 999px;
      margin-right: 6px;
      background: var(--cyan);
      vertical-align: middle;
    }
    .status-box {
      padding: 10px 12px;
      border-radius: 8px;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      font-size: 13px;
      margin-top: 10px;
      word-break: break-all;
    }
    .status-box.ok { border-color: rgba(16, 185, 129, 0.5); color: #b7f5de; }
    .status-box.err { border-color: rgba(255, 59, 48, 0.5); color: #ffb4af; }
    .empty { color: var(--muted); font-size: 13px; padding: 14px 0; }
    .mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .link-btn {
      background: none;
      border: none;
      color: var(--cyan);
      font: inherit;
      font-weight: 600;
      padding: 0;
      cursor: pointer;
    }
    .link-btn:hover { text-decoration: underline; }
    .muted { color: var(--muted); font-size: 12px; }
    .row-actions { display: flex; gap: 6px; align-items: center; }
    .form-stack { display: flex; flex-direction: column; gap: 10px; }
    .room-card {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
      margin-bottom: 12px;
    }
  </style>
</head>
<body>
  <header>
    <div class="header-inner">
      <div class="brand">
        <div class="brand-mark">OL</div>
        <div>
          <h1 id="hubTitle">OpenLaps Global Hub</h1>
          <div class="brand-sub">OpenPit Federated Sim-Racing Leaderboard Network</div>
        </div>
      </div>
      <div class="zero-pii-pill">Zero-PII Verified Ledger</div>
    </div>
    <nav id="tabNav" aria-label="Primary">
      <button type="button" class="tab-btn active" data-tab="leaderboards">Global Leaderboards</button>
      <button type="button" class="tab-btn" data-tab="rankings">Driver Rankings</button>
      <button type="button" class="tab-btn" data-tab="profile">Driver Profile &amp; Passport</button>
      <button type="button" class="tab-btn" data-tab="venues">Venue Directory</button>
      <button type="button" class="tab-btn" data-tab="rooms">Inter-Venue Rooms</button>
      <button type="button" class="tab-btn" data-tab="admin">Hub Admin</button>
    </nav>
  </header>

  <main>
    <section id="panel-leaderboards" class="panel active">
      <div class="card">
        <div class="card-header">
          <h2>Global Best Laps</h2>
          <span class="muted" id="lbMeta">0 laps</span>
        </div>
        <form id="lbFilterForm" class="filters">
          <div class="field">
            <label for="lbSim">Sim</label>
            <select id="lbSim">
              <option value="">All Sims</option>
              <option value="ac">Assetto Corsa</option>
              <option value="acc">ACC</option>
              <option value="iracing">iRacing</option>
              <option value="ams2">AMS2</option>
              <option value="rf2">rFactor 2</option>
              <option value="lmu">Le Mans Ultimate</option>
              <option value="ac-evo">AC Evo</option>
            </select>
          </div>
          <div class="field">
            <label for="lbTrack">Track Slug</label>
            <input id="lbTrack" placeholder="e.g. monza" />
          </div>
          <div class="field">
            <label for="lbCar">Car Slug</label>
            <input id="lbCar" placeholder="e.g. ks_ferrari_488_gt3" />
          </div>
          <div class="field">
            <label for="lbClass">Class</label>
            <input id="lbClass" placeholder="e.g. GT3" />
          </div>
          <label class="checkbox-label"><input type="checkbox" id="lbOfficial" /> Official Only</label>
          <label class="checkbox-label"><input type="checkbox" id="lbFixed" /> Fixed Setup</label>
          <button type="submit" class="btn btn-primary">Apply</button>
        </form>
        <div class="table-wrap" id="lbTableWrap"></div>
      </div>
    </section>

    <section id="panel-rankings" class="panel">
      <div class="card">
        <div class="card-header">
          <h2>Cross-Venue Driver Rankings</h2>
          <span class="muted" id="rkMeta">Merged by Driver Passport ID</span>
        </div>
        <form id="rkFilterForm" class="filters">
          <div class="field">
            <label for="rkSim">Sim</label>
            <select id="rkSim">
              <option value="">All Sims</option>
              <option value="ac">Assetto Corsa</option>
              <option value="acc">ACC</option>
              <option value="iracing">iRacing</option>
              <option value="ams2">AMS2</option>
              <option value="rf2">rFactor 2</option>
              <option value="lmu">Le Mans Ultimate</option>
              <option value="ac-evo">AC Evo</option>
            </select>
          </div>
          <label class="checkbox-label"><input type="checkbox" id="rkOfficial" /> Official Only</label>
          <label class="checkbox-label"><input type="checkbox" id="rkFixed" /> Fixed Setup</label>
          <button type="submit" class="btn btn-primary">Refresh</button>
        </form>
        <div class="table-wrap" id="rkTableWrap"></div>
      </div>
    </section>

    <section id="panel-profile" class="panel">
      <div class="card">
        <h2>Driver Profile Lookup</h2>
        <form id="profileLookupForm" class="filters">
          <div class="field" style="min-width:220px;">
            <label for="profileHandle">Passport Handle</label>
            <input id="profileHandle" placeholder="e.g. apex_driver" required />
          </div>
          <button type="submit" class="btn btn-primary">Lookup</button>
        </form>
        <div id="profileResult"></div>
      </div>
      <div class="grid-2">
        <div class="card">
          <h3>Create Pseudonymous Driver Passport</h3>
          <form id="createPassportForm" class="form-stack">
            <div class="field"><label for="cpHandle">Handle</label><input id="cpHandle" required placeholder="lowercase_handle" /></div>
            <div class="field"><label for="cpDisplay">Display Name</label><input id="cpDisplay" required placeholder="Track Name" /></div>
            <div class="field"><label for="cpHome">Home Venue Slug (optional)</label><input id="cpHome" placeholder="miami-sim-gp" /></div>
            <button type="submit" class="btn btn-primary">Create Passport</button>
          </form>
          <div id="createPassportOut"></div>
        </div>
        <div class="card">
          <h3>Verify / Claim Passport</h3>
          <form id="claimPassportForm" class="form-stack">
            <div class="field"><label for="clHandle">Handle</label><input id="clHandle" required placeholder="lowercase_handle" /></div>
            <div class="field"><label for="clCode">Claim Code</label><input id="clCode" required placeholder="OP-XXXX-XXXX-XXXX" /></div>
            <div class="field"><label for="clVenue">Venue Slug (to link venue)</label><input id="clVenue" placeholder="miami-sim-gp" /></div>
            <button type="submit" class="btn">Verify &amp; Link Venue</button>
          </form>
          <div id="claimPassportOut"></div>
        </div>
      </div>
    </section>

    <section id="panel-venues" class="panel">
      <div class="card">
        <div class="card-header">
          <h2>Approved Venue Directory</h2>
          <button type="button" class="btn" id="refreshVenuesBtn">Refresh</button>
        </div>
        <div id="venuesGrid" class="venue-grid"></div>
      </div>
      <div class="card">
        <h3>Register a Venue Node</h3>
        <form id="registerVenueForm" class="filters">
          <div class="field"><label for="rvSlug">Slug</label><input id="rvSlug" required placeholder="my-sim-venue" /></div>
          <div class="field"><label for="rvName">Name</label><input id="rvName" required placeholder="My Sim Venue" /></div>
          <div class="field"><label for="rvCity">City</label><input id="rvCity" placeholder="Miami" /></div>
          <div class="field"><label for="rvCountry">Country</label><input id="rvCountry" placeholder="US" /></div>
          <div class="field"><label for="rvColor">Accent Hex</label><input id="rvColor" placeholder="#ff3b30" /></div>
          <div class="field"><label for="rvWeb">Website URL</label><input id="rvWeb" placeholder="https://example.com" /></div>
          <button type="submit" class="btn btn-primary">Register Venue</button>
        </form>
        <div id="registerVenueOut"></div>
      </div>
    </section>

    <section id="panel-rooms" class="panel">
      <div class="grid-2">
        <div class="card">
          <h3>Create Inter-Venue Room / Series</h3>
          <form id="createRoomForm" class="form-stack">
            <div class="field"><label for="rmTitle">Title</label><input id="rmTitle" required placeholder="Gulf Coast GT3 Cup" /></div>
            <div class="field"><label for="rmHost">Host Venue Slug</label><input id="rmHost" required placeholder="miami-sim-gp" /></div>
            <div class="field">
              <label for="rmKind">Kind</label>
              <select id="rmKind">
                <option value="points_series">Multi-Round Points Series</option>
                <option value="shared_board">Shared Leaderboard</option>
              </select>
            </div>
            <div class="field">
              <label for="rmSim">Sim</label>
              <select id="rmSim">
                <option value="ac">ac</option>
                <option value="acc">acc</option>
                <option value="iracing">iracing</option>
                <option value="ams2">ams2</option>
                <option value="rf2">rf2</option>
                <option value="lmu">lmu</option>
                <option value="ac-evo">ac-evo</option>
              </select>
            </div>
            <div class="field"><label for="rmTrack">Round 1 Track Slug (optional)</label><input id="rmTrack" placeholder="monza" /></div>
            <div class="field"><label for="rmCar">Round 1 Car Slug (optional)</label><input id="rmCar" placeholder="ks_ferrari_488_gt3" /></div>
            <button type="submit" class="btn btn-primary">Create Room</button>
          </form>
          <div id="createRoomOut"></div>
        </div>
        <div class="card">
          <h3>Join Room by Invite Code</h3>
          <form id="joinRoomForm" class="form-stack">
            <div class="field"><label for="jrCode">Invite Code</label><input id="jrCode" required placeholder="ABCD1234" /></div>
            <div class="field"><label for="jrVenue">Venue Slug</label><input id="jrVenue" required placeholder="austin-sim" /></div>
            <div class="field"><label for="jrColor">Venue Color (hex)</label><input id="jrColor" placeholder="#22d3ee" /></div>
            <button type="submit" class="btn">Join Room</button>
          </form>
          <div id="joinRoomOut"></div>
        </div>
      </div>
      <div class="card">
        <div class="card-header">
          <h2>Active &amp; Finalized Inter-Venue Competitions</h2>
          <button type="button" class="btn" id="refreshRoomsBtn">Refresh</button>
        </div>
        <div id="roomsList"></div>
      </div>
    </section>

    <section id="panel-admin" class="panel">
      <div class="card">
        <h2>Hub Administration &amp; Venue Vetting</h2>
        <div id="adminRoot"></div>
      </div>
    </section>
  </main>

  <script>
    (function () {
      const SAFE_HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

      function el(tag, attrs, children) {
        const node = document.createElement(tag);
        if (attrs) {
          for (const [k, v] of Object.entries(attrs)) {
            if (v === undefined || v === null) continue;
            if (k === "text") node.textContent = String(v);
            else if (k === "className") node.className = String(v);
            else node.setAttribute(k, String(v));
          }
        }
        if (children) {
          for (const child of children) {
            if (child === null || child === undefined) continue;
            node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
          }
        }
        return node;
      }

      function safeColor(color) {
        return typeof color === "string" && SAFE_HEX.test(color.trim()) ? color.trim() : "#22d3ee";
      }

      function safeHttpUrl(url) {
        if (typeof url !== "string") return null;
        try {
          const parsed = new URL(url);
          if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
        } catch (_err) {}
        return null;
      }

      function fmtLap(ms) {
        if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
        const totalSec = Math.floor(ms / 1000);
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        const millis = Math.floor(ms % 1000);
        return mins + ":" + String(secs).padStart(2, "0") + "." + String(millis).padStart(3, "0");
      }

      function showStatus(container, message, ok) {
        const box = el("div", { className: "status-box " + (ok ? "ok" : "err"), text: message });
        container.replaceChildren(box);
      }

      async function api(path, options) {
        const res = await fetch(path, options);
        let data = {};
        try { data = await res.json(); } catch (_err) {}
        if (!res.ok) {
          const msg = data.error || ("HTTP " + res.status);
          throw new Error(msg);
        }
        return data;
      }

      function switchTab(tab) {
        document.querySelectorAll(".tab-btn").forEach((btn) => {
          btn.classList.toggle("active", btn.dataset.tab === tab);
        });
        document.querySelectorAll(".panel").forEach((panel) => {
          panel.classList.toggle("active", panel.id === "panel-" + tab);
        });
        if (tab === "leaderboards") loadLeaderboards();
        if (tab === "rankings") loadRankings();
        if (tab === "venues") loadVenues();
        if (tab === "rooms") loadRooms();
        if (tab === "admin") loadAdmin();
      }

      document.getElementById("tabNav").addEventListener("click", (ev) => {
        const btn = ev.target.closest(".tab-btn");
        if (btn && btn.dataset.tab) switchTab(btn.dataset.tab);
      });

      async function loadLeaderboards() {
        const params = new URLSearchParams();
        const sim = document.getElementById("lbSim").value.trim();
        const track = document.getElementById("lbTrack").value.trim();
        const car = document.getElementById("lbCar").value.trim();
        const carClass = document.getElementById("lbClass").value.trim();
        if (sim) params.set("sim", sim);
        if (track) params.set("trackSlug", track);
        if (car) params.set("carSlug", car);
        if (carClass) params.set("carClass", carClass);
        if (document.getElementById("lbOfficial").checked) params.set("officialOnly", "true");
        if (document.getElementById("lbFixed").checked) params.set("fixedSetupOnly", "true");

        const wrap = document.getElementById("lbTableWrap");
        const meta = document.getElementById("lbMeta");
        try {
          const data = await api("/api/v1/leaderboards?" + params.toString());
          const entries = data.entries || [];
          meta.textContent = data.total + " best laps";
          if (entries.length === 0) {
            wrap.replaceChildren(el("div", { className: "empty", text: "No valid laps match this filter yet." }));
            return;
          }
          const table = el("table");
          table.appendChild(el("thead", null, [
            el("tr", null, [
              el("th", { text: "Pos" }),
              el("th", { text: "Driver" }),
              el("th", { text: "Venue" }),
              el("th", { text: "Sim" }),
              el("th", { text: "Track" }),
              el("th", { text: "Car" }),
              el("th", { className: "num", text: "Lap Time" }),
              el("th", { text: "Flags" }),
            ]),
          ]));
          const tbody = el("tbody");
          for (const row of entries) {
            const dot = el("span", { className: "dot" });
            dot.style.backgroundColor = safeColor(row.venueColor);
            const flags = el("td");
            if (row.verifiedContent) flags.appendChild(el("span", { className: "badge badge-green", text: "Official" }));
            if (row.fixedSetup) flags.appendChild(el("span", { className: "badge badge-cyan", text: "Fixed" }));
            if (row.passportId) flags.appendChild(el("span", { className: "badge badge-amber", text: "Passport" }));

            const driverCell = el("td");
            if (row.passportId) {
              const link = el("button", { type: "button", className: "link-btn", text: row.driverHandle });
              link.addEventListener("click", () => {
                document.getElementById("profileHandle").value = row.driverHandle;
                switchTab("profile");
                lookupDriver(row.driverHandle);
              });
              driverCell.appendChild(link);
            } else {
              driverCell.textContent = row.driverHandle;
            }

            const venueCell = el("td", null, [dot, row.venueName || row.venueSlug]);
            if (row.venueVerified) {
              venueCell.appendChild(document.createTextNode(" "));
              venueCell.appendChild(el("span", { className: "badge badge-green", text: "V" }));
            }

            tbody.appendChild(el("tr", null, [
              el("td", { className: "mono", text: String(row.position) }),
              driverCell,
              venueCell,
              el("td", { text: row.sim.toUpperCase() }),
              el("td", { text: row.trackSlug }),
              el("td", { text: row.carSlug }),
              el("td", { className: "num lap-time", text: fmtLap(row.lapTimeMs) }),
              flags,
            ]));
          }
          table.appendChild(tbody);
          wrap.replaceChildren(table);
        } catch (err) {
          wrap.replaceChildren(el("div", { className: "status-box err", text: err.message }));
        }
      }

      async function loadRankings() {
        const params = new URLSearchParams();
        const sim = document.getElementById("rkSim").value.trim();
        if (sim) params.set("sim", sim);
        if (document.getElementById("rkOfficial").checked) params.set("officialOnly", "true");
        if (document.getElementById("rkFixed").checked) params.set("fixedSetupOnly", "true");

        const wrap = document.getElementById("rkTableWrap");
        try {
          const data = await api("/api/v1/rankings?" + params.toString());
          const rows = data.rankings || [];
          if (rows.length === 0) {
            wrap.replaceChildren(el("div", { className: "empty", text: "No ranked drivers yet." }));
            return;
          }
          const table = el("table");
          table.appendChild(el("thead", null, [
            el("tr", null, [
              el("th", { text: "Rank" }),
              el("th", { text: "Driver" }),
              el("th", { text: "Scope" }),
              el("th", { className: "num", text: "Venues" }),
              el("th", { className: "num", text: "Combos" }),
              el("th", { className: "num", text: "Wins" }),
              el("th", { className: "num", text: "Points" }),
              el("th", { className: "num", text: "Best Lap" }),
            ]),
          ]));
          const tbody = el("tbody");
          for (const row of rows) {
            const driverCell = el("td");
            if (row.passportId) {
              const link = el("button", { type: "button", className: "link-btn", text: row.displayName + " (@" + row.driverHandle + ")" });
              link.addEventListener("click", () => {
                document.getElementById("profileHandle").value = row.driverHandle;
                switchTab("profile");
                lookupDriver(row.driverHandle);
              });
              driverCell.appendChild(link);
            } else {
              driverCell.textContent = row.driverHandle;
            }
            tbody.appendChild(el("tr", null, [
              el("td", { className: "mono", text: String(row.rank) }),
              driverCell,
              el("td", null, [
                el("span", {
                  className: "badge " + (row.passportId ? "badge-amber" : ""),
                  text: row.passportId ? "Global Passport" : row.venues[0] || "Local",
                }),
              ]),
              el("td", { className: "num", text: String(row.venueCount) }),
              el("td", { className: "num", text: String(row.combosRaced) }),
              el("td", { className: "num", text: String(row.wins) }),
              el("td", { className: "num", text: String(row.totalPoints) }),
              el("td", { className: "num lap-time", text: fmtLap(row.bestLapMs) }),
            ]));
          }
          table.appendChild(tbody);
          wrap.replaceChildren(table);
        } catch (err) {
          wrap.replaceChildren(el("div", { className: "status-box err", text: err.message }));
        }
      }

      async function lookupDriver(handle) {
        const out = document.getElementById("profileResult");
        try {
          const data = await api("/api/v1/drivers/" + encodeURIComponent(handle.trim().toLowerCase()));
          const d = data.driver;
          const summary = el("div", { className: "status-box ok" }, [
            el("strong", { text: d.displayName + " (@" + d.handle + ")" }),
            document.createTextNode(" — Passport: " + d.passportId + " | Venues: " + (d.venuesRaced.join(", ") || "none") + " | Points: " + d.totalPoints),
          ]);
          const nodes = [summary];
          if (d.bestLaps && d.bestLaps.length > 0) {
            const table = el("table");
            table.style.marginTop = "12px";
            table.appendChild(el("thead", null, [
              el("tr", null, [
                el("th", { text: "Sim" }),
                el("th", { text: "Track" }),
                el("th", { text: "Car" }),
                el("th", { text: "Venue" }),
                el("th", { className: "num", text: "Best Lap" }),
              ]),
            ]));
            const tbody = el("tbody");
            for (const lap of d.bestLaps) {
              tbody.appendChild(el("tr", null, [
                el("td", { text: lap.sim.toUpperCase() }),
                el("td", { text: lap.trackSlug }),
                el("td", { text: lap.carSlug }),
                el("td", { text: lap.venueName || lap.venueSlug }),
                el("td", { className: "num lap-time", text: fmtLap(lap.lapTimeMs) }),
              ]));
            }
            table.appendChild(tbody);
            nodes.push(el("div", { className: "table-wrap" }, [table]));
          }
          out.replaceChildren(...nodes);
        } catch (err) {
          showStatus(out, err.message, false);
        }
      }

      async function loadVenues() {
        const grid = document.getElementById("venuesGrid");
        try {
          const data = await api("/api/v1/venues");
          const venues = data.venues || [];
          if (venues.length === 0) {
            grid.replaceChildren(el("div", { className: "empty", text: "No approved venues listed yet." }));
            return;
          }
          const cards = venues.map((v) => {
            const card = el("div", { className: "venue-card" });
            card.style.borderLeftColor = safeColor(v.color);
            const title = el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;" }, [
              el("strong", { text: v.name }),
              v.verifiedBadge ? el("span", { className: "badge badge-green", text: "Verified" }) : null,
            ]);
            const loc = [v.city, v.country].filter(Boolean).join(", ") || "Global Network";
            const meta = el("div", { className: "muted", text: v.slug + " · " + loc });
            const stats = el("div", { style: "margin-top:8px;font-size:13px;", text: v.lapCount + " published laps" });
            card.appendChild(title);
            card.appendChild(meta);
            card.appendChild(stats);
            const safeUrl = safeHttpUrl(v.websiteUrl);
            if (safeUrl) {
              const link = el("a", {
                href: safeUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                className: "link-btn",
                style: "display:inline-block;margin-top:8px;font-size:12px;",
                text: safeUrl,
              });
              card.appendChild(link);
            }
            return card;
          });
          grid.replaceChildren(...cards);
        } catch (err) {
          grid.replaceChildren(el("div", { className: "status-box err", text: err.message }));
        }
      }

      async function loadRooms() {
        const list = document.getElementById("roomsList");
        try {
          const data = await api("/api/v1/inter-venue");
          const comps = data.competitions || [];
          if (comps.length === 0) {
            list.replaceChildren(el("div", { className: "empty", text: "No inter-venue competitions created yet." }));
            return;
          }
          const nodes = comps.map((comp) => {
            const card = el("div", { className: "room-card" });
            const header = el("div", { className: "card-header" }, [
              el("div", null, [
                el("strong", { text: comp.title }),
                document.createTextNode(" "),
                el("span", { className: "badge badge-cyan", text: comp.sim.toUpperCase() }),
                el("span", { className: "badge", text: comp.kind }),
              ]),
              el("span", { className: "muted", text: comp.participantCount + " venues · " + comp.roundCount + " rounds" }),
            ]);
            card.appendChild(header);

            const chips = el("div", { style: "margin-bottom:10px;" });
            for (const p of comp.participants || []) {
              const dot = el("span", { className: "dot" });
              dot.style.backgroundColor = safeColor(p.venueColor);
              chips.appendChild(el("span", { className: "badge" }, [dot, p.venueSlug]));
            }
            card.appendChild(chips);

            for (const r of comp.rounds || []) {
              const rBox = el("div", { style: "margin-top:10px;padding-top:10px;border-top:1px solid var(--border);" });
              const rHeader = el("div", { style: "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;" }, [
                el("div", null, [
                  el("strong", { text: "R" + r.roundNumber + ": " + r.name }),
                  document.createTextNode(" "),
                  el("span", { className: "muted", text: "(" + r.trackSlug + (r.carSlug ? " / " + r.carSlug : "") + ")" }),
                  document.createTextNode(" "),
                  el("span", { className: "badge " + (r.frozen ? "badge-amber" : "badge-green"), text: r.frozen ? "FROZEN" : "LIVE" }),
                ]),
              ]);
              if (!r.frozen) {
                const finBtn = el("button", { type: "button", className: "btn", text: "Finalize Round" });
                finBtn.addEventListener("click", async () => {
                  try {
                    await api("/api/v1/inter-venue/" + encodeURIComponent(comp.id) + "/rounds/" + encodeURIComponent(r.id) + "/finalize", { method: "POST" });
                    loadRooms();
                  } catch (err) {
                    alert(err.message);
                  }
                });
                rHeader.appendChild(finBtn);
              }
              rBox.appendChild(rHeader);
              if (r.standings && r.standings.length > 0) {
                const t = el("table");
                t.appendChild(el("thead", null, [el("tr", null, [el("th", { text: "Pos" }), el("th", { text: "Driver" }), el("th", { text: "Venue" }), el("th", { className: "num", text: "Best" }), el("th", { className: "num", text: "Pts" })])]));
                const tb = el("tbody");
                for (const s of r.standings) {
                  tb.appendChild(el("tr", null, [
                    el("td", { className: "mono", text: String(s.position) }),
                    el("td", { text: s.driverHandle }),
                    el("td", { text: s.venueSlug }),
                    el("td", { className: "num lap-time", text: fmtLap(s.bestLapMs) }),
                    el("td", { className: "num", text: String(s.pointsAwarded) }),
                  ]));
                }
                t.appendChild(tb);
                rBox.appendChild(el("div", { className: "table-wrap" }, [t]));
              }
              card.appendChild(rBox);
            }
            return card;
          });
          list.replaceChildren(...nodes);
        } catch (err) {
          list.replaceChildren(el("div", { className: "status-box err", text: err.message }));
        }
      }

      async function loadAdmin() {
        const root = document.getElementById("adminRoot");
        try {
          const status = await api("/api/v1/admin/status");
          if (status.hub && status.hub.name) {
            document.getElementById("hubTitle").textContent = status.hub.name;
          }
          if (status.needsSetup) {
            const out = el("div");
            const form = el("form", { className: "form-stack", style: "max-width:360px;" }, [
              el("div", { className: "muted", text: "First-time setup: create the Hub Administrator account." }),
              el("div", { className: "field" }, [el("label", { text: "Username" }), el("input", { id: "adUser", required: "true" })]),
              el("div", { className: "field" }, [el("label", { text: "Password (min 8 chars)" }), el("input", { id: "adPass", type: "password", required: "true" })]),
              el("button", { type: "submit", className: "btn btn-primary", text: "Initialize Admin" }),
            ]);
            form.addEventListener("submit", async (ev) => {
              ev.preventDefault();
              try {
                await api("/api/v1/admin/setup", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    username: document.getElementById("adUser").value,
                    password: document.getElementById("adPass").value,
                  }),
                });
                loadAdmin();
              } catch (err) {
                showStatus(out, err.message, false);
              }
            });
            root.replaceChildren(form, out);
            return;
          }

          if (!status.authenticated) {
            const out = el("div");
            const form = el("form", { className: "form-stack", style: "max-width:360px;" }, [
              el("div", { className: "muted", text: "Sign in to approve or revoke venues and change registration mode." }),
              el("div", { className: "field" }, [el("label", { text: "Username" }), el("input", { id: "adLoginUser", required: "true" })]),
              el("div", { className: "field" }, [el("label", { text: "Password" }), el("input", { id: "adLoginPass", type: "password", required: "true" })]),
              el("button", { type: "submit", className: "btn btn-primary", text: "Sign In" }),
            ]);
            form.addEventListener("submit", async (ev) => {
              ev.preventDefault();
              try {
                await api("/api/v1/admin/login", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    username: document.getElementById("adLoginUser").value,
                    password: document.getElementById("adLoginPass").value,
                  }),
                });
                loadAdmin();
              } catch (err) {
                showStatus(out, err.message, false);
              }
            });
            root.replaceChildren(form, out);
            return;
          }

          const venuesData = await api("/api/v1/admin/venues");
          const msgOut = el("div");
          const logoutBtn = el("button", { type: "button", className: "btn", text: "Sign Out" });
          logoutBtn.addEventListener("click", async () => {
            await api("/api/v1/admin/logout", { method: "POST" });
            loadAdmin();
          });

          const topBar = el("div", { className: "card-header" }, [
            el("div", { className: "muted", text: "Signed in as " + status.admin.username }),
            logoutBtn,
          ]);

          const modeSelect = el("select", { id: "adRegMode" }, [
            el("option", { value: "approval_required", text: "Approval Required" }),
            el("option", { value: "open", text: "Open Registration" }),
          ]);
          modeSelect.value = status.hub.registrationMode;

          const nameInput = el("input", { id: "adHubName", value: status.hub.name });
          const saveSettingsBtn = el("button", { type: "submit", className: "btn btn-primary", text: "Save Hub Settings" });
          const settingsForm = el("form", { className: "filters" }, [
            el("div", { className: "field", style: "min-width:220px;" }, [el("label", { text: "Hub Name" }), nameInput]),
            el("div", { className: "field" }, [el("label", { text: "Registration Mode" }), modeSelect]),
            saveSettingsBtn,
          ]);
          settingsForm.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            try {
              const res = await api("/api/v1/admin/settings", {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ name: nameInput.value, registrationMode: modeSelect.value }),
              });
              document.getElementById("hubTitle").textContent = res.hub.name;
              showStatus(msgOut, "Settings updated.", true);
            } catch (err) {
              showStatus(msgOut, err.message, false);
            }
          });

          const table = el("table");
          table.appendChild(el("thead", null, [
            el("tr", null, [
              el("th", { text: "Slug" }),
              el("th", { text: "Name" }),
              el("th", { text: "Status" }),
              el("th", { className: "num", text: "Laps" }),
              el("th", { text: "Actions" }),
            ]),
          ]));
          const tbody = el("tbody");
          for (const v of venuesData.venues || []) {
            const badgeClass = v.status === "approved" ? "badge-green" : v.status === "pending" ? "badge-amber" : "badge-red";
            const actions = el("td", { className: "row-actions" });
            if (v.status !== "approved") {
              const appBtn = el("button", { type: "button", className: "btn btn-good", text: "Approve" });
              appBtn.addEventListener("click", async () => {
                await api("/api/v1/admin/venues/" + encodeURIComponent(v.slug) + "/approve", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ verifiedBadge: true }),
                });
                loadAdmin();
              });
              actions.appendChild(appBtn);
            }
            if (v.status !== "revoked") {
              const revBtn = el("button", { type: "button", className: "btn btn-danger", text: "Revoke" });
              revBtn.addEventListener("click", async () => {
                await api("/api/v1/admin/venues/" + encodeURIComponent(v.slug) + "/revoke", { method: "POST" });
                loadAdmin();
              });
              actions.appendChild(revBtn);
            }
            tbody.appendChild(el("tr", null, [
              el("td", { className: "mono", text: v.slug }),
              el("td", { text: v.name }),
              el("td", null, [el("span", { className: "badge " + badgeClass, text: v.status })]),
              el("td", { className: "num", text: String(v.lapCount) }),
              actions,
            ]));
          }
          table.appendChild(tbody);

          root.replaceChildren(topBar, settingsForm, msgOut, el("div", { className: "table-wrap", style: "margin-top:12px;" }, [table]));
        } catch (err) {
          showStatus(root, err.message, false);
        }
      }

      document.getElementById("lbFilterForm").addEventListener("submit", (ev) => {
        ev.preventDefault();
        loadLeaderboards();
      });
      document.getElementById("rkFilterForm").addEventListener("submit", (ev) => {
        ev.preventDefault();
        loadRankings();
      });
      document.getElementById("profileLookupForm").addEventListener("submit", (ev) => {
        ev.preventDefault();
        lookupDriver(document.getElementById("profileHandle").value);
      });
      document.getElementById("createPassportForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const out = document.getElementById("createPassportOut");
        try {
          const payload = {
            handle: document.getElementById("cpHandle").value.trim(),
            displayName: document.getElementById("cpDisplay").value.trim(),
          };
          const home = document.getElementById("cpHome").value.trim();
          if (home) payload.homeVenueSlug = home;
          const res = await api("/api/v1/passports", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          showStatus(
            out,
            "Created passport " + res.passport.passportId + " (@" + res.passport.handle + "). Save your one-time Claim Code: " + res.claimCode,
            true,
          );
        } catch (err) {
          showStatus(out, err.message, false);
        }
      });
      document.getElementById("claimPassportForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const out = document.getElementById("claimPassportOut");
        try {
          const payload = {
            handle: document.getElementById("clHandle").value.trim(),
            claimCode: document.getElementById("clCode").value.trim(),
          };
          const venueSlug = document.getElementById("clVenue").value.trim();
          if (venueSlug) payload.venueSlug = venueSlug;
          const res = await api("/api/v1/passports/claim", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          const linkedNote = res.linkedVenueSlug ? " (linked to venue " + res.linkedVenueSlug + ")" : "";
          showStatus(out, "Verified! Passport ID: " + res.passport.passportId + linkedNote, true);
        } catch (err) {
          showStatus(out, err.message, false);
        }
      });
      document.getElementById("refreshVenuesBtn").addEventListener("click", loadVenues);
      document.getElementById("registerVenueForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const out = document.getElementById("registerVenueOut");
        try {
          const payload = {
            slug: document.getElementById("rvSlug").value.trim(),
            name: document.getElementById("rvName").value.trim(),
          };
          const city = document.getElementById("rvCity").value.trim();
          const country = document.getElementById("rvCountry").value.trim();
          const color = document.getElementById("rvColor").value.trim();
          const websiteUrl = document.getElementById("rvWeb").value.trim();
          if (city) payload.city = city;
          if (country) payload.country = country;
          if (color) payload.color = color;
          if (websiteUrl) payload.websiteUrl = websiteUrl;
          const res = await api("/api/v1/venues/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          showStatus(
            out,
            "Venue " + res.venue.slug + " registered (" + res.venue.status + "). Save your one-time HMAC sharedSecret: " + res.sharedSecret,
            true,
          );
          loadVenues();
        } catch (err) {
          showStatus(out, err.message, false);
        }
      });
      document.getElementById("refreshRoomsBtn").addEventListener("click", loadRooms);
      document.getElementById("createRoomForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const out = document.getElementById("createRoomOut");
        try {
          const track = document.getElementById("rmTrack").value.trim();
          const car = document.getElementById("rmCar").value.trim();
          const payload = {
            title: document.getElementById("rmTitle").value.trim(),
            hostVenueSlug: document.getElementById("rmHost").value.trim(),
            kind: document.getElementById("rmKind").value,
            sim: document.getElementById("rmSim").value,
            rounds: track ? [{ roundNumber: 1, name: "Round 1", trackSlug: track, carSlug: car || null }] : [],
          };
          const res = await api("/api/v1/inter-venue", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          showStatus(out, "Created room \"" + res.competition.title + "\" — Invite Code: " + res.competition.inviteCode, true);
          loadRooms();
        } catch (err) {
          showStatus(out, err.message, false);
        }
      });
      document.getElementById("joinRoomForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const out = document.getElementById("joinRoomOut");
        try {
          const payload = {
            inviteCode: document.getElementById("jrCode").value.trim(),
            venueSlug: document.getElementById("jrVenue").value.trim(),
          };
          const color = document.getElementById("jrColor").value.trim();
          if (color) payload.venueColor = color;
          const res = await api("/api/v1/inter-venue/join", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          showStatus(out, "Joined room \"" + res.competition.title + "\" (" + res.competition.participantCount + " venues).", true);
          loadRooms();
        } catch (err) {
          showStatus(out, err.message, false);
        }
      });

      api("/api/v1/admin/status")
        .then((s) => { if (s.hub && s.hub.name) document.getElementById("hubTitle").textContent = s.hub.name; })
        .catch(() => {});
      loadLeaderboards();
    })();
  </script>
</body>
</html>
`;
