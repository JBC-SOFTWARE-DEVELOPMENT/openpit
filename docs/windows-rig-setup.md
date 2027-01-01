# Windows Rig Agent Setup Guide

The OpenPit Rig Agent (`openpit-agent.exe`) is a single, dependency-free Go binary that runs on each Windows simulator cockpit. It reads live shared-memory telemetry from 7 simulators, launches/stops sessions, supervises the kiosk browser, and connects to your local OpenPit Venue Server over WebSocket (`/ws/rig`).

---

## 1. Create the Rig & Copy Its Token

1. Open your Venue Server Admin Control Room (`http://<venue-ip>:4100/admin`).
2. Add a rig (e.g., `rig-1`, Zone `main`).
3. Copy the one-time **Rig Token** (`op_rig_...`). You can rotate it at any time from Admin — rotating immediately disconnects any old agent and `/ws/live` rig sockets.

---

## 2. Install on a Windows Cockpit

### Option A: Offline LAN / USB Install (Recommended for Air-Gapped Venues)

Copy `openpit-agent-windows-amd64.exe` and `scripts/install-rig-agent.ps1` to a USB drive or local file share, then run in PowerShell on the rig PC:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\install-rig-agent.ps1 `
  -ServerUrl "http://192.168.1.50:4100" `
  -RigId "rig-1" `
  -BinaryPath ".\openpit-agent-windows-amd64.exe" `
  -Sim "ac" `
  -EnableKiosk `
  -StartNow
```

You will be prompted securely for the rig token (so it stays out of PowerShell history). The installer:
- Copies `openpit-agent.exe` to `C:\Program Files\OpenPit\openpit-agent.exe`.
- Saves your rig settings and `OPENPIT_RIG_TOKEN` in `C:\ProgramData\OpenPit\rig.env` with restricted Windows ACLs (`SYSTEM`, `Administrators`, and the installing user only — the token is never placed in Scheduled Task command-line arguments).
- Auto-detects `Documents\Assetto Corsa` when present (override with `-AcDir`).
- Runs `openpit-agent.exe --check-only` to verify connectivity to your Venue Server.
- Registers an interactive logon Scheduled Task (`OpenPitRigAgent`) with automatic restart.

### Option B: Online Install from GitHub Releases

Download from a tagged release and verify its SHA-256 checksum from `SHA256SUMS.txt`:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\install-rig-agent.ps1 `
  -ServerUrl "http://192.168.1.50:4100" `
  -RigId "rig-1" `
  -Version "v0.1.0" `
  -ExpectedSha256 "<sha256-from-SHA256SUMS.txt>" `
  -StartNow
```

---

## 3. Manual Testing & Diagnostics

```powershell
# Check installed version
& "$env:ProgramFiles\OpenPit\openpit-agent.exe" --version

# Run pre-flight health check (JSON output, exit 0 when ready)
& "$env:ProgramFiles\OpenPit\openpit-agent.exe" --check-only --server http://192.168.1.50:4100 --rig-id rig-1

# Emit synthetic Monza telemetry without starting a sim
$env:OPENPIT_RIG_TOKEN = "op_rig_..."
& "$env:ProgramFiles\OpenPit\openpit-agent.exe" --server http://192.168.1.50:4100 --rig-id rig-1 --demo
```

---

## 4. Rotating a Rig Token

1. Rotate the token in Admin Control Room.
2. Re-run `install-rig-agent.ps1` with `-BinaryPath "$env:ProgramFiles\OpenPit\openpit-agent.exe" -StartNow` and enter the new token when prompted (or update `OPENPIT_RIG_TOKEN` in `C:\ProgramData\OpenPit\rig.env` and restart the `OpenPitRigAgent` Scheduled Task).

---

## 5. Uninstalling

```powershell
# Remove binary & Scheduled Task (keeps C:\ProgramData\OpenPit\rig.env)
.\uninstall-rig-agent.ps1

# Remove binary, Scheduled Task, AND rig.env config
.\uninstall-rig-agent.ps1 -PurgeConfig
```
