/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
export const MIGRATION_001_NAME = "001_initial_venue";
export const MIGRATION_001_VERSION = 1;

export const MIGRATION_001_SQL = `
CREATE TABLE IF NOT EXISTS venue_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  logo_url TEXT,
  primary_color TEXT,
  accent_color TEXT,
  theme TEXT NOT NULL DEFAULT 'dark',
  rig_launcher_policy TEXT NOT NULL DEFAULT 'locked_to_staff'
    CHECK (rig_launcher_policy IN ('locked_to_staff', 'walkup_presets', 'full_self_service')),
  mcp_approval_mode TEXT NOT NULL DEFAULT 'out_of_band'
    CHECK (mcp_approval_mode IN ('out_of_band', 'in_band')),
  idle_headline TEXT,
  idle_prompt TEXT,
  idle_video_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO venue_settings (
  id, name, slug, theme, rig_launcher_policy, mcp_approval_mode, timezone, updated_at
) VALUES (
  1,
  'OpenPit Venue',
  'openpit-venue',
  'dark',
  'locked_to_staff',
  'out_of_band',
  'UTC',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON admin_sessions(admin_user_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS device_pairings (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('kiosk', 'tv')),
  label TEXT NOT NULL,
  pairing_code TEXT UNIQUE,
  pairing_expires_at TEXT,
  token_hash TEXT UNIQUE,
  paired_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_pairings_kind ON device_pairings(kind);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('read', 'write', 'mcp')),
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS launch_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sim TEXT NOT NULL,
  mode TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  ai_count INTEGER NOT NULL DEFAULT 0,
  ai_strength INTEGER,
  weather TEXT,
  time_of_day TEXT,
  assists_json TEXT NOT NULL DEFAULT '{}',
  traffic_config_json TEXT,
  start_clock_when_ready INTEGER NOT NULL DEFAULT 1 CHECK (start_clock_when_ready IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_launch_presets_sim ON launch_presets(sim, sort_order);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  color TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drivers (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  passport_id TEXT,
  organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  email TEXT,
  phone TEXT,
  waiver_signed_at TEXT,
  waiver_version TEXT,
  waiver_consent_text TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  is_event_guest INTEGER NOT NULL DEFAULT 0 CHECK (is_event_guest IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drivers_org ON drivers(organization_id);
CREATE INDEX IF NOT EXISTS idx_drivers_passport ON drivers(passport_id);

CREATE TABLE IF NOT EXISTS signup_forms (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  intro TEXT,
  image_url TEXT,
  waiver_text TEXT NOT NULL,
  waiver_version TEXT NOT NULL,
  fields_json TEXT NOT NULL DEFAULT '[]',
  default_tags_json TEXT NOT NULL DEFAULT '[]',
  sponsor_name TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS waiver_submissions (
  id TEXT PRIMARY KEY,
  form_id TEXT NOT NULL REFERENCES signup_forms(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL DEFAULT '{}',
  consent_text TEXT NOT NULL,
  waiver_version TEXT NOT NULL,
  sponsor_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (sponsor_opt_in IN (0, 1)),
  submitted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_waiver_submissions_form ON waiver_submissions(form_id);
CREATE INDEX IF NOT EXISTS idx_waiver_submissions_driver ON waiver_submissions(driver_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT,
  zone TEXT NOT NULL DEFAULT 'main',
  sim TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  server_mode TEXT,
  server_config_json TEXT,
  join_uri TEXT,
  is_public_remote_join INTEGER NOT NULL DEFAULT 0 CHECK (is_public_remote_join IN (0, 1)),
  remote_seats INTEGER NOT NULL DEFAULT 0,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  start_clock_when_ready INTEGER NOT NULL DEFAULT 1 CHECK (start_clock_when_ready IN (0, 1)),
  traffic_config_json TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
CREATE INDEX IF NOT EXISTS idx_sessions_combo ON sessions(sim, track_slug, car_slug);

CREATE TABLE IF NOT EXISTS rigs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT 'main',
  token_hash TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'offline'
    CHECK (status IN ('offline', 'idle', 'demo', 'waiting_start', 'running', 'paused', 'ending')),
  active_sim TEXT,
  active_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  active_driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  active_preset_id TEXT REFERENCES launch_presets(id) ON DELETE SET NULL,
  launcher_policy_override TEXT
    CHECK (launcher_policy_override IS NULL OR launcher_policy_override IN ('locked_to_staff', 'walkup_presets', 'full_self_service')),
  clock_started_at TEXT,
  clock_ends_at TEXT,
  clock_waiting_since TEXT,
  paused_at TEXT,
  remaining_ms_on_pause INTEGER,
  rig_check_status TEXT
    CHECK (rig_check_status IS NULL OR rig_check_status IN ('ready', 'ready_with_warnings', 'not_ready')),
  rig_check_json TEXT,
  last_seen_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rigs_zone_sort ON rigs(zone, sort_order);

CREATE TABLE IF NOT EXISTS session_rigs (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  rig_id TEXT NOT NULL REFERENCES rigs(id) ON DELETE CASCADE,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  car_slug TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (session_id, rig_id)
);
CREATE INDEX IF NOT EXISTS idx_session_rigs_rig ON session_rigs(rig_id);
CREATE INDEX IF NOT EXISTS idx_session_rigs_driver ON session_rigs(driver_id);

CREATE TABLE IF NOT EXISTS laps (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  rig_id TEXT NOT NULL REFERENCES rigs(id) ON DELETE RESTRICT,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  sim TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  car_class TEXT,
  lap_number INTEGER NOT NULL,
  lap_time_ms INTEGER NOT NULL CHECK (lap_time_ms > 0),
  sector_times_json TEXT NOT NULL DEFAULT '[]',
  is_valid INTEGER NOT NULL DEFAULT 1 CHECK (is_valid IN (0, 1)),
  invalid_reason TEXT,
  verified_content INTEGER NOT NULL DEFAULT 0 CHECK (verified_content IN (0, 1)),
  fixed_setup INTEGER NOT NULL DEFAULT 0 CHECK (fixed_setup IN (0, 1)),
  assists_used TEXT NOT NULL DEFAULT '[]',
  is_event_guest INTEGER NOT NULL DEFAULT 0 CHECK (is_event_guest IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  recorded_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_laps_leaderboard ON laps(sim, track_slug, car_slug, is_valid, lap_time_ms);
CREATE INDEX IF NOT EXISTS idx_laps_driver ON laps(driver_id, sim, track_slug, car_slug);
CREATE INDEX IF NOT EXISTS idx_laps_session ON laps(session_id);
CREATE INDEX IF NOT EXISTS idx_laps_recorded ON laps(recorded_at);

CREATE TABLE IF NOT EXISTS traffic_runs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  rig_id TEXT NOT NULL REFERENCES rigs(id) ON DELETE RESTRICT,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  sim TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  max_combo INTEGER NOT NULL DEFAULT 0,
  near_misses INTEGER NOT NULL DEFAULT 0,
  top_speed_kmh REAL NOT NULL DEFAULT 0,
  lives_total INTEGER NOT NULL DEFAULT 3,
  lives_remaining INTEGER NOT NULL DEFAULT 3,
  is_valid INTEGER NOT NULL DEFAULT 1 CHECK (is_valid IN (0, 1)),
  is_event_guest INTEGER NOT NULL DEFAULT 0 CHECK (is_event_guest IN (0, 1)),
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_traffic_runs_leaderboard ON traffic_runs(sim, track_slug, car_slug, is_valid, score DESC);
CREATE INDEX IF NOT EXISTS idx_traffic_runs_driver ON traffic_runs(driver_id);
CREATE INDEX IF NOT EXISTS idx_traffic_runs_session ON traffic_runs(session_id);

CREATE TABLE IF NOT EXISTS open_track_events (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('laps', 'traffic')),
  sim TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  rig_ids_json TEXT NOT NULL DEFAULT '[]',
  minutes_per_guest INTEGER NOT NULL CHECK (minutes_per_guest > 0),
  setup_gap_seconds INTEGER NOT NULL DEFAULT 0,
  auto_advance INTEGER NOT NULL DEFAULT 1 CHECK (auto_advance IN (0, 1)),
  lives INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  leaderboard_slug TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS open_track_guests (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES open_track_events(id) ON DELETE CASCADE,
  driver_id TEXT REFERENCES drivers(id) ON DELETE SET NULL,
  guest_name TEXT NOT NULL,
  queue_order INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'assigned', 'racing', 'paused', 'done')),
  assigned_rig_id TEXT REFERENCES rigs(id) ON DELETE SET NULL,
  remaining_ms INTEGER,
  runs_completed INTEGER NOT NULL DEFAULT 0,
  best_lap_ms INTEGER,
  best_traffic_score INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_open_track_guests_queue ON open_track_guests(event_id, queue_order);

CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sim TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  car_class TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  access_scope TEXT NOT NULL DEFAULT 'both'
    CHECK (access_scope IN ('venue', 'remote', 'both')),
  conditions_json TEXT NOT NULL DEFAULT '{}',
  rules_json TEXT NOT NULL DEFAULT '{}',
  prizes_text TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'closed')),
  leaderboard_slug TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_challenges_status_window ON challenges(status, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS leagues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sim TEXT NOT NULL,
  format TEXT NOT NULL,
  points_json TEXT NOT NULL DEFAULT '[25,18,15,12,10,8,6,4,2,1]',
  rules_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS league_entries (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  car_slug TEXT,
  checked_in INTEGER NOT NULL DEFAULT 0 CHECK (checked_in IN (0, 1)),
  heat_number INTEGER,
  seed_order INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (league_id, driver_id)
);
CREATE INDEX IF NOT EXISTS idx_league_entries_league ON league_entries(league_id, seed_order);

CREATE TABLE IF NOT EXISTS league_rounds (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL,
  name TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT,
  stage TEXT NOT NULL DEFAULT 'checkin'
    CHECK (stage IN ('checkin', 'practice', 'qualifying', 'heats', 'mains', 'feature', 'complete')),
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  started_at TEXT,
  completed_at TEXT,
  UNIQUE (league_id, round_number)
);

CREATE TABLE IF NOT EXISTS league_results (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES league_rounds(id) ON DELETE CASCADE,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  best_lap_ms INTEGER,
  total_time_ms INTEGER,
  penalty_seconds REAL NOT NULL DEFAULT 0,
  disqualified INTEGER NOT NULL DEFAULT 0 CHECK (disqualified IN (0, 1)),
  points_awarded INTEGER NOT NULL DEFAULT 0,
  stage_label TEXT,
  UNIQUE (round_id, driver_id)
);
CREATE INDEX IF NOT EXISTS idx_league_results_league_driver ON league_results(league_id, driver_id);

CREATE TABLE IF NOT EXISTS leaderboards (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('laps', 'traffic')),
  orientation TEXT NOT NULL DEFAULT 'landscape'
    CHECK (orientation IN ('landscape', 'portrait')),
  theme_json TEXT NOT NULL DEFAULT '{}',
  filters_json TEXT NOT NULL DEFAULT '{}',
  include_global_times INTEGER NOT NULL DEFAULT 0 CHECK (include_global_times IN (0, 1)),
  max_rows INTEGER NOT NULL DEFAULT 15,
  sponsor_logos_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS discord_integrations (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  webhook_url TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS federation_peers (
  id TEXT PRIMARY KEY,
  hub_name TEXT NOT NULL,
  hub_url TEXT NOT NULL,
  venue_slug TEXT NOT NULL,
  shared_secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  publish_laps INTEGER NOT NULL DEFAULT 1 CHECK (publish_laps IN (0, 1)),
  pull_global INTEGER NOT NULL DEFAULT 1 CHECK (pull_global IN (0, 1)),
  last_sync_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS federation_outbox (
  id TEXT PRIMARY KEY,
  peer_id TEXT NOT NULL REFERENCES federation_peers(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  UNIQUE (peer_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_federation_outbox_pending ON federation_outbox(status, next_retry_at);

CREATE TABLE IF NOT EXISTS hub_global_cache (
  id TEXT PRIMARY KEY,
  hub_id TEXT NOT NULL,
  venue_slug TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  driver_public_id TEXT NOT NULL,
  driver_handle TEXT NOT NULL,
  passport_id TEXT,
  sim TEXT NOT NULL,
  track_slug TEXT NOT NULL,
  car_slug TEXT NOT NULL,
  car_class TEXT,
  lap_time_ms INTEGER NOT NULL CHECK (lap_time_ms > 0),
  sector_times_json TEXT NOT NULL DEFAULT '[]',
  verified_content INTEGER NOT NULL DEFAULT 0 CHECK (verified_content IN (0, 1)),
  fixed_setup INTEGER NOT NULL DEFAULT 0 CHECK (fixed_setup IN (0, 1)),
  assists_used TEXT NOT NULL DEFAULT '[]',
  recorded_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hub_global_cache_lookup ON hub_global_cache(sim, track_slug, car_slug, lap_time_ms);
CREATE INDEX IF NOT EXISTS idx_hub_global_cache_driver ON hub_global_cache(hub_id, venue_slug, driver_public_id);

CREATE TABLE IF NOT EXISTS ai_action_approvals (
  id TEXT PRIMARY KEY,
  tool_name TEXT NOT NULL,
  args_json TEXT NOT NULL,
  impact_summary TEXT NOT NULL,
  confirmation_token_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'expired')),
  requested_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT,
  result_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_action_approvals_status ON ai_action_approvals(status, requested_at);

CREATE TABLE IF NOT EXISTS ai_audit_logs (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args_redacted_json TEXT NOT NULL,
  outcome TEXT NOT NULL,
  approval_id TEXT REFERENCES ai_action_approvals(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_audit_logs_created ON ai_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_audit_logs_actor ON ai_audit_logs(actor);

CREATE TRIGGER IF NOT EXISTS trg_ai_audit_logs_no_update
BEFORE UPDATE ON ai_audit_logs
BEGIN
  SELECT RAISE(ABORT, 'ai_audit_logs is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_ai_audit_logs_no_delete
BEFORE DELETE ON ai_audit_logs
BEGIN
  SELECT RAISE(ABORT, 'ai_audit_logs is append-only');
END;
`;
