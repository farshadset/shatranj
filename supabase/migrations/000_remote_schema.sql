-- Generated from the live Supabase project by supabase CLI's access token,
-- so the local test stack is the same schema the site runs on. Do not edit by hand;
-- change the database and regenerate.
--
-- Regenerate with:
--   scripts/dump-remote-schema.py

set client_min_messages = warning;
set check_function_bodies = false;

-- ===== extensions (4) =====
create extension if not exists pg_stat_statements schema extensions;
create extension if not exists pgcrypto schema extensions;
create extension if not exists supabase_vault schema vault;
create extension if not exists "uuid-ossp" schema extensions;

-- ===== sequences (4) =====
create sequence if not exists public.cheat_reports_id_seq;
create sequence if not exists public.client_events_id_seq;
create sequence if not exists public.game_moves_id_seq;
create sequence if not exists public.puzzle_attempts_id_seq;

-- ===== enums (1) =====
create type review_label as enum ('no_assistance', 'assistance_found', 'insufficient', 'not_reviewed');

-- ===== tables (45) =====
create table if not exists public.account_links (id uuid not null default gen_random_uuid(), provider text not null, owner_username text not null, owner_kind text not null default 'account'::text, external_id text, external_username text not null, display_name text, avatar_url text, country text, title text, joined_at timestamp with time zone, verified boolean not null default false, verification_method text not null default 'username_only'::text, ratings jsonb not null default '{}'::jsonb, stats jsonb not null default '{}'::jsonb, token_ciphertext text, token_created_at timestamp with time zone, last_synced_at timestamp with time zone, last_imported_at timestamp with time zone, last_sync_error text, imported_game_count integer not null default 0, created_at timestamp with time zone not null default now(), updated_at timestamp with time zone not null default now(), auto_sync boolean not null default false, merge_history boolean not null default false);
create table if not exists public.admin_credentials (id boolean not null default true, password_hash text not null, updated_at timestamp with time zone not null default now());
create table if not exists public.admin_passkeys (id uuid not null default gen_random_uuid(), credential_id text not null, public_key bytea not null, counter bigint not null default 0, device_name text, transports text[], attestation_type text, aaguid text, created_at timestamp with time zone not null default now(), last_used_at timestamp with time zone);
create table if not exists public.anti_cheat_settings (id boolean not null default true, armed boolean not null default false, min_agreeing_signals integer not null default 3, min_games_flagged integer not null default 5, min_baseline_samples integer not null default 5, warning_cooldown_days integer not null default 30, min_plies integer not null default 16, skip_opening_plies integer not null default 8, engine_depth integer not null default 8, updated_at timestamp with time zone not null default now());
create table if not exists public.backup_runs (id uuid not null default gen_random_uuid(), kind text not null, status text not null default 'requested'::text, requested_at timestamp with time zone not null default now(), started_at timestamp with time zone, finished_at timestamp with time zone, duration_ms integer, size_bytes bigint, checksum_sha256 text, file_path text, offsite text, error text, details jsonb not null default '{}'::jsonb, source_run_id uuid);
create table if not exists public.bot_stars (client_id text not null, bot_tier_id text not null, stars smallint not null, accuracy numeric(5,2), room_id text not null, updated_at timestamp with time zone not null default now());
create table if not exists public.cheat_reports (id bigint generated always as identity not null, room_id text not null, reporter_key text not null, reported_key text not null, reason text, created_at timestamp with time zone not null default now());
create table if not exists public.cheating_warnings (id text not null, player_key text not null, room_id text not null, acknowledged boolean not null default false, created_at timestamp with time zone not null default now());
create table if not exists public.client_events (id bigint generated always as identity not null, created_at timestamp with time zone not null default now(), source text not null default 'client'::text, kind text not null, name text not null, fingerprint text not null, message text, stack text, route text, room_id text, client_id text, user_agent text, detail jsonb not null default '{}'::jsonb);
create table if not exists public.daily_usage (identity text not null, feature text not null, day date not null, used integer not null default 0, updated_at timestamp with time zone not null default now());
create table if not exists public.daily_usage_events (identity text not null, feature text not null, event_id text not null, day date not null, created_at timestamp with time zone not null default now());
create table if not exists public.engine_answers (position_key text not null, fen text not null, san text not null, uci text not null, cp integer not null, top_moves jsonb not null default '[]'::jsonb, engine_depth integer not null, engine_variant text not null, answer_version text not null default 'answer-v3'::text, computed_at timestamp with time zone not null default now());
create table if not exists public.engine_budget (day date not null default ((now() AT TIME ZONE 'utc'::text))::date, seconds numeric(10,2) not null default 0, updated_at timestamp with time zone not null default now());
create table if not exists public.feature_usage (feature text not null, uses bigint not null default 1, last_used_at timestamp with time zone not null default now());
create table if not exists public.friendships (requester_id uuid not null, addressee_id uuid not null, status text not null default 'pending'::text, created_at timestamp with time zone not null default now(), responded_at timestamp with time zone);
create table if not exists public.game_analysis_queue (room_id text not null, enqueued_at timestamp with time zone not null default now(), attempts integer not null default 0, last_error text);
create table if not exists public.game_chat (id text not null, room_id text not null, sender_color text not null, sender_name text not null default ''::text, type text not null default 'text'::text, value text not null, created_at timestamp with time zone not null default now());
create table if not exists public.game_first_move (room_id text not null, started_at timestamp with time zone not null, seconds integer not null, cleared_at timestamp with time zone, aborted_at timestamp with time zone);
create table if not exists public.game_invites (id text not null default gen_random_uuid(), from_id uuid not null, to_id uuid not null, room_id text not null, time_control_minutes integer not null, increment_seconds integer not null, status text not null default 'pending'::text, created_at timestamp with time zone not null default now());
create table if not exists public.game_moves (id bigint generated always as identity not null, room_id text not null, ply integer not null, from_square text not null, to_square text not null, san text not null, piece text, white_time_ms integer not null default 0, black_time_ms integer not null default 0, created_at timestamp with time zone not null default now(), lag_claim_ms integer not null default 0, lag_refund_ms integer not null default 0);
create table if not exists public.game_reviews (room_id text not null, payload jsonb not null, engine_depth integer not null, review_version text not null, computed_at timestamp with time zone not null default now());
create table if not exists public.game_sessions (token_hash text not null, room_id text not null, player_id text not null, player_name text not null, color text, client_id text not null default ''::text, created_at timestamp with time zone not null default now(), last_seen_at timestamp with time zone not null default now());
create table if not exists public.game_strength_analyses (room_id text not null, white_key text, black_key text, white_p25_elo integer, white_p50_elo integer, black_p25_elo integer, black_p50_elo integer, white_tail_gap integer, black_tail_gap integer, white_think_cv real, black_think_cv real, white_forced_move_ms real, black_forced_move_ms real, white_branching_move_ms real, black_branching_move_ms real, white_top_move_rate real, black_top_move_rate real, white_mean_cp_loss real, black_mean_cp_loss real, white_score real, black_score real, verdict text not null default 'clean'::text, detail jsonb not null default '{}'::jsonb, analyzer_version text not null, analyzed_at timestamp with time zone not null default now(), review_label review_label default 'not_reviewed'::review_label, white_deviation double precision, black_deviation double precision);
create table if not exists public.games (room_id text not null, status text not null default 'waiting'::text, fen text not null, pgn text not null default ''::text, turn text not null default 'white'::text, winner text, draw_reason text, last_move jsonb, time_control_ms integer not null default 0, increment_ms integer not null default 0, white_time_ms integer not null default 0, black_time_ms integer not null default 0, active_since timestamp with time zone, white_player jsonb, black_player jsonb, white_player_id text, black_player_id text, spectator_count integer not null default 0, rematch_offer jsonb, draw_offer jsonb, version integer not null default 1, created_at timestamp with time zone not null default now(), updated_at timestamp with time zone not null default now(), matchmaking_open boolean not null default false, rated_applied boolean not null default false, opponent_is_bot boolean not null default false, start_fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'::text, rating_voided boolean not null default false, rating_void_reason text, rating_voided_at timestamp with time zone, rating_white_delta integer, rating_black_delta integer, bot_rating integer, matchmaking_expires_at timestamp with time zone, lobby_open boolean not null default false, ended_at timestamp with time zone, move_count integer not null default 0, correspondence boolean not null default false, draw_declines jsonb not null default '{"black": 0, "white": 0}'::jsonb, rematch_room_id text);
create table if not exists public.guest_ratings (client_id text not null, rating integer not null default 1200, games_played integer not null default 0, updated_at timestamp with time zone not null default now());
create table if not exists public.imported_games (id uuid not null default gen_random_uuid(), link_id uuid not null, provider text not null, external_game_id text not null, played_at timestamp with time zone, rated boolean, time_class text, time_control text, rules text, result text not null default 'unknown'::text, owner_color text, opponent_username text, opponent_rating integer, owner_rating integer, opening text, eco text, accuracy numeric, move_count integer, url text, imported_at timestamp with time zone not null default now());
create table if not exists public.news_article_bodies (key text not null, title_fa text not null, blocks_fa jsonb not null, hero_image text, byline text, published_at timestamp with time zone, rewritten_at timestamp with time zone not null default now(), source text not null default 'deepseek-browser'::text, previous_title_fa text, previous_summary_fa text, previous_blocks_fa jsonb);
create table if not exists public.news_articles (key text not null, title text not null, title_original text not null, summary text not null default ''::text, link text not null, source_id text not null, source_name text not null, source_label text not null, source_accent text not null default '#22d3ee'::text, published_at timestamp with time zone, image_url text, image_checked_at timestamp with time zone, fetched_at timestamp with time zone not null default now(), approved_at timestamp with time zone, rewritten_at timestamp with time zone, rewrite_source text);
create table if not exists public.oauth_accounts (id uuid not null default gen_random_uuid(), provider text not null, subject text not null, email text, email_verified boolean not null default false, display_name text, avatar_url text, profile_id uuid not null, normalized_username text not null, created_at timestamp with time zone not null default now(), updated_at timestamp with time zone not null default now(), last_login_at timestamp with time zone);
create table if not exists public.player_category_rating_history (player_key text not null, category text not null, rating integer not null, room_id text not null default ''::text, recorded_at timestamp with time zone not null default now());
create table if not exists public.player_category_ratings (player_key text not null, category text not null, rating integer not null default 1200, games_played integer not null default 0, updated_at timestamp with time zone not null default now());
create table if not exists public.player_rating_merge_adjustments (player_key text not null, category text not null, delta integer not null default 0, extra_games integer not null default 0, updated_at timestamp with time zone not null default now());
create table if not exists public.player_strength_profiles (player_key text not null, baseline_elo integer, baseline_samples integer not null default 0, baseline_mad real not null default 0, baseline_updated_at timestamp with time zone, clean_plays integer not null default 0, flagged_plays integer not null default 0, reports_received integer not null default 0, last_warned_at timestamp with time zone, warnings_issued integer not null default 0, created_at timestamp with time zone not null default now(), updated_at timestamp with time zone not null default now(), quality_mean double precision, quality_m2 double precision, quality_samples integer not null default 0);
create table if not exists public.profile_notifications (id text not null default gen_random_uuid(), user_id uuid not null, type text not null, actor_username text not null, read boolean not null default false, created_at timestamp with time zone not null default now());
create table if not exists public.profile_views (profile_key text not null, viewer_key text not null, viewed_at timestamp with time zone not null default now(), view_day date generated always as (((viewed_at AT TIME ZONE 'UTC'::text))::date) stored not null);
create table if not exists public.profiles (id uuid not null default gen_random_uuid(), username text not null, normalized_username text not null, password_hash text, created_at timestamp with time zone not null default now(), last_active_at timestamp with time zone, auth_user_id uuid, rating integer not null default 1200, games_played integer not null default 0, rating_key text default (gen_random_uuid())::text, presence_visibility text not null default 'everyone'::text, plan text not null default 'free'::text, game_history_visibility text not null default 'everyone'::text);
create table if not exists public.provider_game_reviews (room_id text not null, payload jsonb not null, engine_depth integer not null, review_version text not null, computed_at timestamp with time zone not null default now());
create table if not exists public.puzzle_attempts (id bigint generated always as identity not null, profile_id uuid not null, puzzle_id text not null, solved boolean not null, attempts smallint not null default 1, hint_used boolean not null default false, elapsed_ms integer, puzzle_rating integer, rating_before integer, rating_after integer, rating_delta integer, created_at timestamp with time zone not null default now());
create table if not exists public.puzzle_player_stats (profile_id uuid not null, rating integer not null default 1200, deviation integer not null default 200, solved_count integer not null default 0, attempt_count integer not null default 0, streak integer not null default 0, best_streak integer not null default 0, last_played_at timestamp with time zone, updated_at timestamp with time zone not null default now());
create table if not exists public.puzzle_progress (profile_id uuid not null, puzzle_id text not null, solved boolean not null default false, attempts smallint not null default 0, hint_used boolean not null default false, elapsed_ms integer, rating_at_time integer, solved_at timestamp with time zone, updated_at timestamp with time zone not null default now());
create table if not exists public.puzzle_ratings (player_key text not null, rating integer not null default 1500, deviation double precision not null default 150, volatility double precision not null default 0.06, solved_count integer not null default 0, attempt_count integer not null default 0, streak integer not null default 0, best_streak integer not null default 0, last_played_at timestamp with time zone, updated_at timestamp with time zone not null default now());
create table if not exists public.puzzle_seen (player_key text not null, puzzle_id text not null, solved boolean not null default false, attempts smallint not null default 1, hint_used boolean not null default false, puzzle_rating integer, rating_at_time integer, rating_delta integer, solved_at timestamp with time zone, first_seen_at timestamp with time zone not null default now(), updated_at timestamp with time zone not null default now());
create table if not exists public.puzzles (id text not null, fen text not null, solution text[] not null, last_move text, initial_ply integer, rating integer not null, rating_deviation integer not null, popularity integer not null, nb_plays bigint not null default 0, themes text[] not null default '{}'::text[], opening_tags text[] not null default '{}'::text[], game_url text, side_to_move character(1) not null, difficulty smallint not null, move_count smallint not null, created_at timestamp with time zone not null default now());
create table if not exists public.sync_import_jobs (id uuid not null default gen_random_uuid(), link_id uuid not null, owner_username text not null, owner_kind text not null default 'account'::text, provider text not null, status text not null default 'queued'::text, scanned integer not null default 0, stored integer not null default 0, skipped integer not null default 0, error text, created_at timestamp with time zone not null default now(), started_at timestamp with time zone, finished_at timestamp with time zone, updated_at timestamp with time zone not null default now(), max_games integer);
create table if not exists public.sync_link_history (id uuid not null default gen_random_uuid(), owner_username text not null, owner_kind text not null default 'account'::text, provider text not null, external_id text, external_username text not null, linked_at timestamp with time zone not null default now());

-- ===== views (1) =====
create or replace view public.confirmed_clean_games as
 SELECT room_id,
    white_key,
    black_key,
    white_score,
    black_score
   FROM game_strength_analyses
  WHERE review_label = 'no_assistance'::review_label;;

-- ===== constraints (122) =====
alter table public.account_links add constraint account_links_pkey PRIMARY KEY (id);
alter table public.admin_credentials add constraint admin_credentials_pkey PRIMARY KEY (id);
alter table public.admin_passkeys add constraint admin_passkeys_pkey PRIMARY KEY (id);
alter table public.anti_cheat_settings add constraint anti_cheat_settings_pkey PRIMARY KEY (id);
alter table public.backup_runs add constraint backup_runs_pkey PRIMARY KEY (id);
alter table public.bot_stars add constraint bot_stars_pkey PRIMARY KEY (client_id, bot_tier_id);
alter table public.cheat_reports add constraint cheat_reports_pkey PRIMARY KEY (id);
alter table public.cheating_warnings add constraint cheating_warnings_pkey PRIMARY KEY (id);
alter table public.client_events add constraint client_events_pkey PRIMARY KEY (id);
alter table public.daily_usage add constraint daily_usage_pkey PRIMARY KEY (identity, feature, day);
alter table public.daily_usage_events add constraint daily_usage_events_pkey PRIMARY KEY (identity, feature, event_id, day);
alter table public.engine_budget add constraint engine_budget_pkey PRIMARY KEY (day);
alter table public.feature_usage add constraint feature_usage_pkey PRIMARY KEY (feature);
alter table public.friendships add constraint friendships_pkey PRIMARY KEY (requester_id, addressee_id);
alter table public.game_analysis_queue add constraint game_analysis_queue_pkey PRIMARY KEY (room_id);
alter table public.game_chat add constraint game_chat_pkey PRIMARY KEY (id);
alter table public.game_first_move add constraint game_first_move_pkey PRIMARY KEY (room_id);
alter table public.game_invites add constraint game_invites_pkey PRIMARY KEY (id);
alter table public.game_moves add constraint game_moves_pkey PRIMARY KEY (id);
alter table public.game_sessions add constraint game_sessions_pkey PRIMARY KEY (token_hash);
alter table public.game_strength_analyses add constraint game_strength_analyses_pkey PRIMARY KEY (room_id);
alter table public.games add constraint games_pkey PRIMARY KEY (room_id);
alter table public.guest_ratings add constraint guest_ratings_pkey PRIMARY KEY (client_id);
alter table public.imported_games add constraint imported_games_pkey PRIMARY KEY (id);
alter table public.news_article_bodies add constraint news_article_bodies_pkey PRIMARY KEY (key);
alter table public.news_articles add constraint news_articles_pkey PRIMARY KEY (key);
alter table public.oauth_accounts add constraint oauth_accounts_pkey PRIMARY KEY (id);
alter table public.player_category_rating_history add constraint player_category_rating_history_pkey PRIMARY KEY (player_key, category, recorded_at);
alter table public.player_category_ratings add constraint player_category_ratings_pkey PRIMARY KEY (player_key, category);
alter table public.player_rating_merge_adjustments add constraint player_rating_merge_adjustments_pkey PRIMARY KEY (player_key, category);
alter table public.player_strength_profiles add constraint player_strength_profiles_pkey PRIMARY KEY (player_key);
alter table public.profile_notifications add constraint profile_notifications_pkey PRIMARY KEY (id);
alter table public.profile_views add constraint profile_views_pkey PRIMARY KEY (profile_key, viewer_key, view_day);
alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);
alter table public.puzzle_attempts add constraint puzzle_attempts_pkey PRIMARY KEY (id);
alter table public.puzzle_player_stats add constraint puzzle_player_stats_pkey PRIMARY KEY (profile_id);
alter table public.puzzle_progress add constraint puzzle_progress_pkey PRIMARY KEY (profile_id, puzzle_id);
alter table public.puzzle_ratings add constraint puzzle_ratings_pkey PRIMARY KEY (player_key);
alter table public.puzzle_seen add constraint puzzle_seen_pkey PRIMARY KEY (player_key, puzzle_id);
alter table public.puzzles add constraint puzzles_pkey PRIMARY KEY (id);
alter table public.sync_import_jobs add constraint sync_import_jobs_pkey PRIMARY KEY (id);
alter table public.sync_link_history add constraint sync_link_history_pkey PRIMARY KEY (id);
alter table public.account_links add constraint account_links_provider_owner_username_key UNIQUE (provider, owner_username);
alter table public.admin_passkeys add constraint admin_passkeys_credential_id_key UNIQUE (credential_id);
alter table public.cheat_reports add constraint cheat_reports_room_id_reporter_key_key UNIQUE (room_id, reporter_key);
alter table public.engine_answers add constraint engine_answers_identity_key UNIQUE (position_key, engine_depth, engine_variant, answer_version);
alter table public.game_moves add constraint game_moves_room_id_ply_key UNIQUE (room_id, ply);
alter table public.game_reviews add constraint game_reviews_identity_key UNIQUE (room_id, engine_depth, review_version);
alter table public.imported_games add constraint imported_games_link_id_external_game_id_key UNIQUE (link_id, external_game_id);
alter table public.oauth_accounts add constraint oauth_accounts_provider_subject_key UNIQUE (provider, subject);
alter table public.profiles add constraint profiles_auth_user_id_key UNIQUE (auth_user_id);
alter table public.profiles add constraint profiles_normalized_username_key UNIQUE (normalized_username);
alter table public.provider_game_reviews add constraint provider_game_reviews_identity_key UNIQUE (room_id, engine_depth, review_version);
alter table public.account_links add constraint account_links_owner_kind_check CHECK ((owner_kind = ANY (ARRAY['account'::text, 'guest'::text])));
alter table public.account_links add constraint account_links_provider_check CHECK ((provider = ANY (ARRAY['lichess'::text, 'chesscom'::text])));
alter table public.account_links add constraint account_links_verification_method_check CHECK ((verification_method = ANY (ARRAY['oauth'::text, 'username_only'::text, 'profile_token'::text])));
alter table public.admin_credentials add constraint admin_credentials_singleton CHECK (id);
alter table public.anti_cheat_settings add constraint anti_cheat_settings_id_check CHECK (id);
alter table public.backup_runs add constraint backup_runs_kind_check CHECK ((kind = ANY (ARRAY['backup'::text, 'restore_test'::text])));
alter table public.backup_runs add constraint backup_runs_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'running'::text, 'succeeded'::text, 'failed'::text])));
alter table public.bot_stars add constraint bot_stars_accuracy_check CHECK (((accuracy >= (0)::numeric) AND (accuracy <= (100)::numeric)));
alter table public.bot_stars add constraint bot_stars_stars_check CHECK (((stars >= 1) AND (stars <= 3)));
alter table public.client_events add constraint client_events_kind_check CHECK ((kind = ANY (ARRAY['error'::text, 'frustration'::text, 'network'::text])));
alter table public.client_events add constraint client_events_source_check CHECK ((source = ANY (ARRAY['client'::text, 'server'::text])));
alter table public.daily_usage add constraint daily_usage_used_check CHECK ((used >= 0));
alter table public.feature_usage add constraint feature_usage_uses_check CHECK ((uses >= 1));
alter table public.friendships add constraint friendships_check CHECK ((requester_id <> addressee_id));
alter table public.friendships add constraint friendships_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text])));
alter table public.game_chat add constraint game_chat_sender_color_check CHECK ((sender_color = ANY (ARRAY['white'::text, 'black'::text, 'spectator'::text])));
alter table public.game_chat add constraint game_chat_type_check CHECK ((type = ANY (ARRAY['text'::text, 'sticker'::text])));
alter table public.game_sessions add constraint game_sessions_color_check CHECK ((color = ANY (ARRAY['white'::text, 'black'::text])));
alter table public.game_strength_analyses add constraint game_strength_analyses_verdict_check CHECK ((verdict = ANY (ARRAY['clean'::text, 'watch'::text, 'flagged'::text])));
alter table public.games add constraint games_black_time_ms_check CHECK ((black_time_ms >= 0));
alter table public.games add constraint games_bot_rating_range CHECK (((bot_rating IS NULL) OR ((bot_rating >= 300) AND (bot_rating <= 3800))));
alter table public.games add constraint games_increment_ms_check CHECK ((increment_ms >= 0));
alter table public.games add constraint games_spectator_count_check CHECK ((spectator_count >= 0));
alter table public.games add constraint games_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'active'::text, 'checkmate'::text, 'draw'::text, 'timeout'::text])));
alter table public.games add constraint games_time_control_ms_check CHECK ((time_control_ms >= 0));
alter table public.games add constraint games_turn_check CHECK ((turn = ANY (ARRAY['white'::text, 'black'::text])));
alter table public.games add constraint games_version_check CHECK ((version > 0));
alter table public.games add constraint games_white_time_ms_check CHECK ((white_time_ms >= 0));
alter table public.games add constraint games_winner_check CHECK ((winner = ANY (ARRAY['white'::text, 'black'::text])));
alter table public.imported_games add constraint imported_games_owner_color_check CHECK ((owner_color = ANY (ARRAY['white'::text, 'black'::text])));
alter table public.imported_games add constraint imported_games_provider_check CHECK ((provider = ANY (ARRAY['lichess'::text, 'chesscom'::text])));
alter table public.imported_games add constraint imported_games_result_check CHECK ((result = ANY (ARRAY['win'::text, 'loss'::text, 'draw'::text, 'unknown'::text])));
alter table public.news_article_bodies add constraint news_article_bodies_blocks_is_array CHECK ((jsonb_typeof(blocks_fa) = 'array'::text));
alter table public.player_category_ratings add constraint player_category_ratings_category_check CHECK ((category = ANY (ARRAY['bullet'::text, 'blitz'::text, 'rapid'::text, 'daily'::text])));
alter table public.player_rating_merge_adjustments add constraint player_rating_merge_adjustments_category_check CHECK ((category = ANY (ARRAY['global'::text, 'bullet'::text, 'blitz'::text, 'rapid'::text, 'daily'::text])));
alter table public.profiles add constraint profiles_game_history_visibility_check CHECK ((game_history_visibility = ANY (ARRAY['everyone'::text, 'friends'::text, 'nobody'::text])));
alter table public.profiles add constraint profiles_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'bronze'::text, 'silver'::text, 'gold'::text])));
alter table public.sync_import_jobs add constraint sync_import_jobs_max_games_check CHECK (((max_games IS NULL) OR (max_games > 0)));
alter table public.sync_import_jobs add constraint sync_import_jobs_provider_check CHECK ((provider = ANY (ARRAY['lichess'::text, 'chesscom'::text])));
alter table public.sync_import_jobs add constraint sync_import_jobs_scanned_check CHECK ((scanned >= 0));
alter table public.sync_import_jobs add constraint sync_import_jobs_skipped_check CHECK ((skipped >= 0));
alter table public.sync_import_jobs add constraint sync_import_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'error'::text])));
alter table public.sync_import_jobs add constraint sync_import_jobs_stored_check CHECK ((stored >= 0));
alter table public.sync_link_history add constraint sync_link_history_provider_check CHECK ((provider = ANY (ARRAY['lichess'::text, 'chesscom'::text])));
alter table public.backup_runs add constraint backup_runs_source_run_id_fkey FOREIGN KEY (source_run_id) REFERENCES backup_runs(id) ON DELETE SET NULL;
alter table public.cheat_reports add constraint cheat_reports_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.cheating_warnings add constraint cheating_warnings_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.friendships add constraint friendships_addressee_id_fkey FOREIGN KEY (addressee_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.friendships add constraint friendships_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.game_analysis_queue add constraint game_analysis_queue_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.game_chat add constraint game_chat_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.game_first_move add constraint game_first_move_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.game_invites add constraint game_invites_from_id_fkey FOREIGN KEY (from_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.game_invites add constraint game_invites_to_id_fkey FOREIGN KEY (to_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.game_moves add constraint game_moves_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.game_reviews add constraint game_reviews_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.game_sessions add constraint game_sessions_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.game_strength_analyses add constraint game_strength_analyses_room_id_fkey FOREIGN KEY (room_id) REFERENCES games(room_id) ON DELETE CASCADE;
alter table public.imported_games add constraint imported_games_link_id_fkey FOREIGN KEY (link_id) REFERENCES account_links(id) ON DELETE CASCADE;
alter table public.news_article_bodies add constraint news_article_bodies_key_fkey FOREIGN KEY (key) REFERENCES news_articles(key) ON DELETE CASCADE;
alter table public.oauth_accounts add constraint oauth_accounts_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.profile_notifications add constraint profile_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.profiles add constraint profiles_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.puzzle_attempts add constraint puzzle_attempts_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.puzzle_attempts add constraint puzzle_attempts_puzzle_id_fkey FOREIGN KEY (puzzle_id) REFERENCES puzzles(id) ON DELETE CASCADE;
alter table public.puzzle_player_stats add constraint puzzle_player_stats_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.puzzle_progress add constraint puzzle_progress_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.puzzle_progress add constraint puzzle_progress_puzzle_id_fkey FOREIGN KEY (puzzle_id) REFERENCES puzzles(id) ON DELETE CASCADE;
alter table public.sync_import_jobs add constraint sync_import_jobs_link_id_fkey FOREIGN KEY (link_id) REFERENCES account_links(id) ON DELETE CASCADE;

-- ===== indexes (59) =====
CREATE INDEX account_links_auto_sync_due_idx ON public.account_links USING btree (last_imported_at) WHERE auto_sync;
CREATE INDEX backup_runs_kind_requested_at_idx ON public.backup_runs USING btree (kind, requested_at DESC);
CREATE UNIQUE INDEX backup_runs_one_active_idx ON public.backup_runs USING btree (kind) WHERE (status = ANY (ARRAY['requested'::text, 'running'::text]));
CREATE INDEX cheat_reports_reported_idx ON public.cheat_reports USING btree (reported_key, created_at DESC);
CREATE INDEX cheating_warnings_player_room_idx ON public.cheating_warnings USING btree (player_key, room_id);
CREATE UNIQUE INDEX cheating_warnings_player_room_unique ON public.cheating_warnings USING btree (player_key, room_id);
CREATE INDEX cheating_warnings_unacknowledged_idx ON public.cheating_warnings USING btree (player_key, room_id) WHERE (acknowledged = false);
CREATE INDEX client_events_created_at_idx ON public.client_events USING btree (created_at DESC);
CREATE INDEX client_events_fingerprint_created_at_idx ON public.client_events USING btree (fingerprint, created_at DESC);
CREATE INDEX client_events_kind_created_at_idx ON public.client_events USING btree (kind, created_at DESC);
CREATE INDEX daily_usage_day_idx ON public.daily_usage USING btree (day);
CREATE INDEX daily_usage_events_day_idx ON public.daily_usage_events USING btree (day);
CREATE INDEX friendships_addressee_idx ON public.friendships USING btree (addressee_id, status);
CREATE INDEX game_analysis_queue_pending_idx ON public.game_analysis_queue USING btree (enqueued_at) WHERE (attempts < 5);
CREATE INDEX game_chat_room_idx ON public.game_chat USING btree (room_id, created_at);
CREATE INDEX game_first_move_pending_idx ON public.game_first_move USING btree (started_at) WHERE ((cleared_at IS NULL) AND (aborted_at IS NULL));
CREATE INDEX game_invites_to_idx ON public.game_invites USING btree (to_id, status);
CREATE INDEX game_moves_room_idx ON public.game_moves USING btree (room_id, ply);
CREATE INDEX game_sessions_client_id_idx ON public.game_sessions USING btree (client_id, room_id);
CREATE INDEX game_sessions_last_seen_idx ON public.game_sessions USING btree (last_seen_at);
CREATE INDEX game_sessions_player_id_idx ON public.game_sessions USING btree (player_id);
CREATE INDEX game_sessions_room_id_idx ON public.game_sessions USING btree (room_id);
CREATE INDEX game_strength_analyses_review_label_idx ON public.game_strength_analyses USING btree (review_label);
CREATE INDEX game_strength_analyses_verdict_idx ON public.game_strength_analyses USING btree (verdict) WHERE (verdict <> 'clean'::text);
CREATE INDEX games_correspondence_lobby_idx ON public.games USING btree (created_at) WHERE ((status = 'waiting'::text) AND lobby_open AND correspondence);
CREATE INDEX games_fast_lobby_idx ON public.games USING btree (created_at) WHERE ((status = 'waiting'::text) AND lobby_open AND (NOT correspondence));
CREATE INDEX games_lobby_expiry_idx ON public.games USING btree (matchmaking_expires_at) WHERE ((status = 'waiting'::text) AND lobby_open);
CREATE INDEX games_lobby_idx ON public.games USING btree (created_at DESC) WHERE (lobby_open AND (status = 'waiting'::text) AND (NOT opponent_is_bot) AND (NOT correspondence));
CREATE INDEX games_matchmaking_queue_idx ON public.games USING btree (created_at) WHERE ((status = 'waiting'::text) AND matchmaking_open);
CREATE INDEX games_open_staleness_idx ON public.games USING btree (status, updated_at) WHERE (status = ANY (ARRAY['waiting'::text, 'active'::text]));
CREATE INDEX games_status_idx ON public.games USING btree (status);
CREATE INDEX games_updated_at_idx ON public.games USING btree (updated_at);
CREATE INDEX games_waiting_expiry_idx ON public.games USING btree (matchmaking_expires_at) WHERE (status = 'waiting'::text);
CREATE INDEX imported_games_link_eco_idx ON public.imported_games USING btree (link_id, eco);
CREATE INDEX imported_games_link_played_at_idx ON public.imported_games USING btree (link_id, played_at DESC NULLS LAST);
CREATE INDEX imported_games_link_result_idx ON public.imported_games USING btree (link_id, result);
CREATE INDEX news_articles_approved_idx ON public.news_articles USING btree (approved_at) WHERE (approved_at IS NOT NULL);
CREATE UNIQUE INDEX news_articles_recent_idx ON public.news_articles USING btree (published_at DESC NULLS LAST, fetched_at DESC);
CREATE INDEX news_articles_rewritten_idx ON public.news_articles USING btree (rewritten_at DESC) WHERE (rewritten_at IS NOT NULL);
CREATE INDEX news_articles_source_idx ON public.news_articles USING btree (source_id, published_at DESC NULLS LAST) WHERE (approved_at IS NOT NULL);
CREATE INDEX oauth_accounts_profile_id_idx ON public.oauth_accounts USING btree (profile_id);
CREATE INDEX oauth_accounts_provider_email_idx ON public.oauth_accounts USING btree (provider, lower(email));
CREATE INDEX player_category_rating_history_key_time_idx ON public.player_category_rating_history USING btree (player_key, category, recorded_at);
CREATE INDEX player_strength_profiles_flagged_idx ON public.player_strength_profiles USING btree (flagged_plays) WHERE (flagged_plays > 0);
CREATE INDEX profile_notifications_user_idx ON public.profile_notifications USING btree (user_id, read);
CREATE INDEX profile_views_profile_idx ON public.profile_views USING btree (profile_key);
CREATE INDEX profiles_auth_user_id_idx ON public.profiles USING btree (auth_user_id) WHERE (auth_user_id IS NOT NULL);
CREATE UNIQUE INDEX profiles_rating_key_idx ON public.profiles USING btree (rating_key) WHERE (rating_key IS NOT NULL);
CREATE UNIQUE INDEX profiles_username_key ON public.profiles USING btree (lower(username));
CREATE INDEX puzzle_attempts_profile_idx ON public.puzzle_attempts USING btree (profile_id, created_at DESC);
CREATE INDEX puzzle_progress_recent_idx ON public.puzzle_progress USING btree (profile_id, updated_at DESC);
CREATE INDEX puzzle_seen_player_idx ON public.puzzle_seen USING btree (player_key);
CREATE INDEX puzzles_difficulty_rating_idx ON public.puzzles USING btree (difficulty, rating);
CREATE INDEX puzzles_opening_tags_idx ON public.puzzles USING gin (opening_tags);
CREATE INDEX puzzles_themes_idx ON public.puzzles USING gin (themes);
CREATE UNIQUE INDEX sync_import_jobs_active_link_idx ON public.sync_import_jobs USING btree (link_id) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));
CREATE INDEX sync_import_jobs_owner_idx ON public.sync_import_jobs USING btree (owner_username, created_at DESC);
CREATE INDEX sync_import_jobs_queued_idx ON public.sync_import_jobs USING btree (created_at) WHERE (status = 'queued'::text);
CREATE INDEX sync_link_history_owner_idx ON public.sync_link_history USING btree (owner_username, provider, linked_at DESC);

-- ===== functions (72) =====
CREATE OR REPLACE FUNCTION public.abort_expired_first_moves()
 RETURNS TABLE(room_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_room_id text;
begin
  for v_room_id in
    update public.game_first_move f
       set aborted_at = now()
     where f.aborted_at is null
       and f.cleared_at is null
       and now() >= f.started_at + make_interval(secs => f.seconds)
       and exists (
         select 1
           from public.games g
          where g.room_id = f.room_id
            and g.status = 'active'
            and g.rated_applied = false
       )
    returning f.room_id
  loop
    update public.games g
       set status      = 'draw',
           winner      = null,
           draw_reason = 'aborted: nobody made the first move',
           active_since = null,
           version      = g.version + 1,
           updated_at   = now()
     where g.room_id = v_room_id
       and g.status = 'active';

    room_id := v_room_id;
    return next;
  end loop;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.abort_first_move_by_player(p_room_id text, p_player_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row public.games;
begin
  select g.* into v_row
    from public.games g
   where g.room_id = p_room_id
     and g.status = 'active'
     and g.rated_applied = false
     and (g.white_player_id = p_player_id or g.black_player_id = p_player_id);

  if not found then
    return false;
  end if;

  if exists (
    select 1 from public.game_moves m
     where m.room_id = p_room_id
       and m.ply >= 2
  ) then
    return false;
  end if;

  -- Best effort: the pending row is usually already cleared by the first move,
  -- and the abort below is what actually ends the game.
  update public.game_first_move f
     set aborted_at = now()
   where f.room_id = p_room_id
     and f.aborted_at is null
     and f.cleared_at is null;

  update public.games g
     set status       = 'draw',
         winner       = null,
         draw_reason  = 'aborted: opening conceded',
         active_since = null,
         version      = g.version + 1,
         updated_at   = now()
   where g.room_id = p_room_id
     and g.status = 'active';

  return true;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.accept_rematch(p_old_room_id text, p_new_room_id text, p_white_player_id text, p_white_player_name text, p_black_player_id text, p_black_player_name text, p_time_control_ms integer, p_increment_ms integer, p_start_fen text)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
begin
  insert into public.games (
    room_id, fen, time_control_ms, increment_ms,
    white_time_ms, black_time_ms, status,
    white_player, white_player_id,
    black_player, black_player_id,
    active_since
  )
  values (
    p_new_room_id, p_start_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms, 'active',
    jsonb_build_object('id', p_white_player_id, 'name', p_white_player_name, 'color', 'white'),
    p_white_player_id,
    jsonb_build_object('id', p_black_player_id, 'name', p_black_player_name, 'color', 'black'),
    p_black_player_id,
    now()
  )
  on conflict (room_id) do update
    set status       = 'active',
        active_since = now(),
        updated_at   = now()
  returning * into v_game;

  if v_game.room_id is null then
    raise exception 'REMATCH_FAILED' using errcode = 'P0001';
  end if;

  update public.games
     set rematch_offer = null,
         rematch_room_id = p_new_room_id,
         version = version + 1,
         updated_at = now()
   where room_id = p_old_room_id;

  update public.game_sessions
     set room_id = p_new_room_id,
         color   = case when player_id = p_white_player_id then 'white' else 'black' end,
         last_seen_at = now()
   where room_id = p_old_room_id
     and player_id in (p_white_player_id, p_black_player_id);

  if not found then
    raise exception 'REMATCH_SESSIONS_MISSING' using errcode = 'P0001';
  end if;

  return v_game;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.add_game_chat(p_room_id text, p_id text, p_sender_color text, p_sender_name text, p_type text, p_value text)
 RETURNS game_chat
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_row public.game_chat;
begin
  insert into public.game_chat (room_id, id, sender_color, sender_name, type, value)
  values (p_room_id, p_id, p_sender_color, coalesce(p_sender_name, ''), coalesce(p_type, 'text'), p_value)
  on conflict (id) do update set value = excluded.value
  returning * into v_row;

  delete from public.game_chat c
   where c.room_id = p_room_id
     and c.id not in (
       select keep.id
         from public.game_chat keep
        where keep.room_id = p_room_id
        order by keep.created_at desc, keep.id desc
        limit 100
     );

  return v_row;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.apply_game_move(p_room_id text, p_from text, p_to text, p_san text, p_piece text, p_fen text, p_pgn text, p_turn text, p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer, p_expected_version integer, p_winner text DEFAULT NULL::text, p_draw_reason text DEFAULT NULL::text, p_last_move jsonb DEFAULT NULL::jsonb, p_active_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_status text DEFAULT 'active'::text, p_clear_draw_offer boolean DEFAULT false, p_moved_color text DEFAULT NULL::text, p_lag_refund_ms integer DEFAULT 0, p_lag_claim_ms integer DEFAULT 0)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
  v_ply integer;
  v_is_move boolean;
  v_white_ms integer;
  v_black_ms integer;
  v_elapsed_ms double precision;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_game from public.games where room_id = p_room_id;
  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  v_is_move := p_from <> '' or p_to <> '';

  -- The clock is charged here, on the database's clock, for every real move in
  -- a game that has one. A bot game has none — the stored numbers pass through
  -- untouched, the same contract `clocksAfterMove` used to keep. A mirror
  -- write has no `p_moved_color`: the charge was made where the move was
  -- applied, and this function records it rather than judging it again.
  --
  -- The verdict comes before the move: a player whose time was gone when the
  -- write ran has not completed a move, so the position, the move record and
  -- the opening window are left exactly as they were and the flag is what the
  -- row says. Whoever moves first against an expired clock — the mover trying
  -- again, a poll noticing — records the same loss either way.
  if v_is_move and p_moved_color is not null
     and not v_game.opponent_is_bot and v_game.active_since is not null then
    v_elapsed_ms := greatest(
      0,
      ceil(extract(epoch from (clock_timestamp() - v_game.active_since)) * 1000)
    );
    -- The refund can soften a move but never pay for time that was not
    -- spent: it is clamped to the elapsed it is subtracted from.
    v_elapsed_ms := greatest(
      0,
      v_elapsed_ms - least(coalesce(p_lag_refund_ms, 0), v_elapsed_ms)
    );
    if v_game.turn = 'white' then
      v_white_ms := greatest(0, floor(v_game.white_time_ms - v_elapsed_ms))::int;
      v_black_ms := v_game.black_time_ms;
    else
      v_white_ms := v_game.white_time_ms;
      v_black_ms := greatest(0, floor(v_game.black_time_ms - v_elapsed_ms))::int;
    end if;

    if (case when v_game.turn = 'white' then v_white_ms else v_black_ms end) <= 0 then
      update public.games
         set white_time_ms  = case when v_game.turn = 'white' then 0 else white_time_ms end,
             black_time_ms  = case when v_game.turn = 'black' then 0 else black_time_ms end,
             status         = 'timeout',
             winner         = case when v_game.turn = 'white' then 'black' else 'white' end,
             draw_reason    = case when v_game.turn = 'white'
                                   then 'White ran out of time'
                                   else 'Black ran out of time' end,
             active_since   = null,
             version        = version + 1,
             updated_at     = clock_timestamp()
       where room_id = p_room_id
         and status = 'active'
         and version = p_expected_version
      returning * into v_game;

      if v_game.room_id is null then
        raise sqlstate 'PT409' using message = 'STALE_VERSION';
      end if;
      return v_game;
    end if;

    -- The Fischer increment belongs to the mover who finished in time.
    if v_game.turn = 'white' then
      v_white_ms := v_white_ms + p_increment_ms;
    else
      v_black_ms := v_black_ms + p_increment_ms;
    end if;
  else
    -- No clock to judge: the caller's numbers stand when it sent any, and the
    -- stored ones do when it did not.
    v_white_ms := coalesce(p_white_time_ms, v_game.white_time_ms);
    v_black_ms := coalesce(p_black_time_ms, v_game.black_time_ms);
  end if;

  update public.games
     set fen            = p_fen,
         pgn            = p_pgn,
         turn           = p_turn,
         winner         = p_winner,
         draw_reason    = p_draw_reason,
         last_move      = coalesce(p_last_move, last_move),
         draw_offer     = case when p_clear_draw_offer then null else draw_offer end,
         white_time_ms  = v_white_ms,
         black_time_ms  = v_black_ms,
         increment_ms   = p_increment_ms,
         active_since   = case
                           when p_status in ('checkmate', 'draw', 'timeout') then null
                           else coalesce(p_active_since, clock_timestamp())
                         end,
         status         = p_status,
         version        = version + 1,
         updated_at     = clock_timestamp()
   where room_id = p_room_id
     and version = p_expected_version
  returning * into v_game;

  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  if v_is_move then
    select coalesce(max(ply), 0) + 1 into v_ply from public.game_moves where room_id = p_room_id;

    insert into public.game_moves (
      room_id, ply, from_square, to_square, san, piece,
      white_time_ms, black_time_ms, lag_claim_ms, lag_refund_ms
    )
    values (
      p_room_id, v_ply, p_from, p_to, p_san, p_piece,
      v_white_ms, v_black_ms,
      greatest(0, coalesce(p_lag_claim_ms, 0)),
      greatest(0, coalesce(p_lag_refund_ms, 0))
    )
    on conflict (room_id, ply) do nothing;

    -- Somebody played. The opening window has served its purpose.
    update public.game_first_move
       set cleared_at = clock_timestamp()
     where room_id = p_room_id
       and cleared_at is null
       and aborted_at is null;
  end if;

  return v_game;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.apply_puzzle_result(p_player_key text, p_puzzle_id text, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_solved boolean, p_hint_used boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_key        text;
  v_stats      public.puzzle_ratings%rowtype;
  v_seen       public.puzzle_seen%rowtype;
  v_update     record;
  v_score      double precision;
  v_idle       double precision;
  v_rating_before integer;
  v_delta      integer;
  v_streak     integer;
  v_best_streak integer;
begin
  v_key := public.puzzle_player_key(p_player_key);
  if v_key is null or length(v_key) < 4 then
    raise exception 'INVALID_PLAYER_KEY';
  end if;

  insert into public.puzzle_ratings (player_key)
  values (v_key)
  on conflict (player_key) do nothing;

  select * into v_stats
  from public.puzzle_ratings
  where player_key = v_key
  for update;

  select * into v_seen
  from public.puzzle_seen
  where player_key = v_key and puzzle_id = p_puzzle_id;

  -- Already rated: record the attempt, change nothing else.
  if found then
    update public.puzzle_seen
       set attempts = least(attempts + 1, 32767),
           hint_used = hint_used or p_hint_used,
           solved = solved or p_solved,
           solved_at = case
             when p_solved and solved_at is null then now()
             else solved_at
           end,
           updated_at = now()
     where player_key = v_key and puzzle_id = p_puzzle_id;

    return jsonb_build_object(
      'applied', false,
      'reason', 'ALREADY_PLAYED',
      'rating', v_stats.rating,
      'deviation', v_stats.deviation,
      'delta', 0,
      'streak', v_stats.streak,
      'bestStreak', v_stats.best_streak,
      'solvedCount', v_stats.solved_count,
      'attemptCount', v_stats.attempt_count
    );
  end if;

  v_rating_before := v_stats.rating;
  v_score := case when p_solved and not p_hint_used then 1 else 0 end;

  -- Idle time as rating periods, so a solver returning after months is treated
  -- as less certain of their rating than one who just played.
  v_idle := case
    when v_stats.last_played_at is null then 0
    else least(30,
      greatest(0, extract(epoch from (now() - v_stats.last_played_at)) / 86400) * 0.21436)
  end;

  select * into v_update
  from public.puzzle_glicko_update(
    v_stats.rating, v_stats.deviation, v_stats.volatility,
    p_puzzle_rating, p_puzzle_deviation, v_score, v_idle
  );

  v_delta := (v_update.rating - v_rating_before)::integer;
  v_streak := case when v_score = 1 then v_stats.streak + 1 else 0 end;
  v_best_streak := greatest(v_stats.best_streak, v_streak);

  insert into public.puzzle_seen (
    player_key, puzzle_id, solved, attempts, hint_used,
    puzzle_rating, rating_at_time, rating_delta, solved_at
  )
  values (
    v_key, p_puzzle_id, p_solved, 1, p_hint_used,
    round(p_puzzle_rating)::integer, v_rating_before, v_delta,
    case when p_solved then now() else null end
  )
  on conflict (player_key, puzzle_id) do nothing;

  update public.puzzle_ratings
     set rating = v_update.rating,
         deviation = v_update.deviation,
         volatility = v_update.volatility,
         solved_count = solved_count + case when p_solved then 1 else 0 end,
         attempt_count = attempt_count + 1,
         streak = v_streak,
         best_streak = v_best_streak,
         last_played_at = now(),
         updated_at = now()
   where player_key = v_key;

  return jsonb_build_object(
    'applied', true,
    'rating', v_update.rating,
    'deviation', v_update.deviation,
    'volatility', v_update.volatility,
    'delta', v_delta,
    'expected', round(v_update.expected::numeric, 6),
    'score', v_score,
    'ratingBefore', v_rating_before,
    'streak', v_streak,
    'bestStreak', v_best_streak,
    'solvedCount', v_stats.solved_count + case when p_solved then 1 else 0 end,
    'attemptCount', v_stats.attempt_count + 1,
    'provisional', v_update.deviation > 80
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.apply_rated_result(p_room_id text, p_result text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game         public.games%rowtype;
  v_white_raw    text;
  v_black_raw    text;
  v_white_key    text;
  v_black_key    text;
  v_white_rating integer;
  v_white_games  integer;
  v_black_rating integer;
  v_black_games  integer;
  v_white_score  numeric;
  v_black_score  numeric;
  v_white_e      numeric;
  v_black_e      numeric;
  v_white_k      integer;
  v_black_k      integer;
  v_white_delta  integer;
  v_black_delta  integer;
  v_category     text;
begin
  select * into v_game from public.games where room_id = p_room_id for update;

  if not found then
    raise exception 'room % not found', p_room_id;
  end if;

  if v_game.rated_applied then
    return;
  end if;

  if v_game.rating_voided then
    update public.games set rated_applied = true where room_id = p_room_id;
    return;
  end if;

  if p_result = 'white' then
    v_white_score := 1; v_black_score := 0;
  elsif p_result = 'black' then
    v_white_score := 0; v_black_score := 1;
  elsif p_result = 'draw' then
    v_white_score := 0.5; v_black_score := 0.5;
  else
    raise exception 'result must be white, black or draw';
  end if;

  select
    max(case when color = 'white' then client_id end),
    max(case when color = 'black' then client_id end)
  into v_white_raw, v_black_raw
  from public.game_sessions
  where room_id = p_room_id;

  v_white_key := case
    when v_white_raw is null then null
    when v_white_raw like 'u:%' or v_white_raw like 'g:%' then v_white_raw
    else 'g:' || v_white_raw
  end;
  v_black_key := case
    when v_black_raw is null then null
    when v_black_raw like 'u:%' or v_black_raw like 'g:%' then v_black_raw
    else 'g:' || v_black_raw
  end;

  if v_white_key is null or v_black_key is null then
    update public.games set rated_applied = true where room_id = p_room_id;
    return;
  end if;

  v_category := case
    when v_game.correspondence then 'daily'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 180000 then 'bullet'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 600000 then 'blitz'
    else 'rapid'
  end;

  if v_white_key like 'u:%' then
    select rating, games_played into v_white_rating, v_white_games
      from public.profiles where rating_key = substr(v_white_key, 3);
  else
    select rating, games_played into v_white_rating, v_white_games
      from public.guest_ratings where client_id = substr(v_white_key, 3);
  end if;

  if v_black_key like 'u:%' then
    select rating, games_played into v_black_rating, v_black_games
      from public.profiles where rating_key = substr(v_black_key, 3);
  else
    select rating, games_played into v_black_rating, v_black_games
      from public.guest_ratings where client_id = substr(v_black_key, 3);
  end if;

  v_white_rating := coalesce(v_white_rating, 1200);
  v_white_games  := coalesce(v_white_games, 0);
  v_black_rating := coalesce(v_black_rating, 1200);
  v_black_games  := coalesce(v_black_games, 0);

  v_white_e := 1 / (1 + power(10, ((v_black_rating - v_white_rating)::numeric / 400)));
  v_black_e := 1 - v_white_e;

  v_white_k := case when v_white_games < 30 then 40
                    when v_white_rating >= 2400 then 10
                    else 20 end;
  v_black_k := case when v_black_games < 30 then 40
                    when v_black_rating >= 2400 then 10
                    else 20 end;

  v_white_delta := (case when (v_white_k * (v_white_score - v_white_e)) >= 0
                          then floor(v_white_k * (v_white_score - v_white_e) + 0.5)
                          else -floor(-(v_white_k * (v_white_score - v_white_e)) + 0.5) end)::int;
  v_black_delta := (case when (v_black_k * (v_black_score - v_black_e)) >= 0
                          then floor(v_black_k * (v_black_score - v_black_e) + 0.5)
                          else -floor(-(v_black_k * (v_black_score - v_black_e)) + 0.5) end)::int;

  if v_white_key like 'u:%' then
    update public.profiles
       set rating = greatest(1, rating + v_white_delta),
           games_played = games_played + 1
     where rating_key = substr(v_white_key, 3);
  else
    update public.guest_ratings
       set rating = greatest(1, rating + v_white_delta),
           games_played = games_played + 1
     where client_id = substr(v_white_key, 3);
  end if;

  if v_black_key like 'u:%' then
    update public.profiles
       set rating = greatest(1, rating + v_black_delta),
           games_played = games_played + 1
     where rating_key = substr(v_black_key, 3);
  else
    update public.guest_ratings
       set rating = greatest(1, rating + v_black_delta),
           games_played = games_played + 1
     where client_id = substr(v_black_key, 3);
  end if;

  insert into public.player_category_ratings (player_key, category, rating, games_played, updated_at)
  values
    (v_white_key, v_category, greatest(1, v_white_rating + v_white_delta), 1, now()),
    (v_black_key, v_category, greatest(1, v_black_rating + v_black_delta), 1, now())
  on conflict (player_key, category) do update
    set rating = greatest(1, excluded.rating),
        games_played = player_category_ratings.games_played + 1,
        updated_at = excluded.updated_at;

  insert into public.player_category_rating_history (player_key, category, rating, room_id, recorded_at)
  values
    (v_white_key, v_category, greatest(1, v_white_rating + v_white_delta), p_room_id, now()),
    (v_black_key, v_category, greatest(1, v_black_rating + v_black_delta), p_room_id, now())
  on conflict (player_key, category, recorded_at) do nothing;

  update public.games
     set rated_applied = true,
         rating_white_delta = v_white_delta,
         rating_black_delta = v_black_delta
   where room_id = p_room_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.apply_rating_merge(p_player_key text, p_global_rating integer, p_global_games integer, p_categories jsonb, p_adjustments jsonb, p_imported_history jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rating_key text := substr(p_player_key, 3);
begin
  if p_player_key not like 'u:%' then
    raise exception 'rating merge expects a profile key, got %', p_player_key;
  end if;

  update public.profiles
     set rating = greatest(1, p_global_rating),
         games_played = greatest(0, p_global_games)
   where rating_key = v_rating_key;

  insert into public.player_category_ratings (player_key, category, rating, games_played, updated_at)
  select p_player_key,
         entry->>'category',
         greatest(1, coalesce((entry->>'rating')::integer, 1200)),
         greatest(0, coalesce((entry->>'games_played')::integer, 0)),
         now()
    from jsonb_array_elements(coalesce(p_categories, '[]'::jsonb)) as entry
  on conflict (player_key, category) do update
    set rating = excluded.rating,
        games_played = excluded.games_played,
        updated_at = excluded.updated_at;

  delete from public.player_category_rating_history
   where player_key = p_player_key
     and room_id like 'imported:%';

  insert into public.player_category_rating_history (player_key, category, rating, room_id, recorded_at)
  select p_player_key,
         entry->>'category',
         greatest(1, (entry->>'rating')::integer),
         entry->>'room_id',
         (entry->>'recorded_at')::timestamptz
    from jsonb_array_elements(coalesce(p_imported_history, '[]'::jsonb)) as entry
  on conflict (player_key, category, recorded_at) do nothing;

  delete from public.player_rating_merge_adjustments where player_key = p_player_key;

  insert into public.player_rating_merge_adjustments (player_key, category, delta, extra_games, updated_at)
  select p_player_key,
         entry->>'category',
         coalesce((entry->>'delta')::integer, 0),
         coalesce((entry->>'extra_games')::integer, 0),
         now()
    from jsonb_array_elements(coalesce(p_adjustments, '[]'::jsonb)) as entry
  on conflict (player_key, category) do update
    set delta = excluded.delta,
        extra_games = excluded.extra_games,
        updated_at = excluded.updated_at;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.award_bot_star(p_client_id text, p_bot_tier_id text, p_stars smallint, p_accuracy numeric, p_room_id text)
 RETURNS smallint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_stars smallint;
begin
  insert into public.bot_stars (client_id, bot_tier_id, stars, accuracy, room_id)
    values (p_client_id, p_bot_tier_id, p_stars, p_accuracy, p_room_id)
    on conflict (client_id, bot_tier_id) do update
      set stars = greatest(public.bot_stars.stars, excluded.stars),
          accuracy = excluded.accuracy,
          room_id = excluded.room_id,
          updated_at = now()
    returning stars into v_stars;
  return v_stars;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.charge_engine_seconds(p_seconds numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_seconds numeric;
begin
  insert into engine_budget (day, seconds)
    values ((now() at time zone 'utc')::date, greatest(0.0, p_seconds))
  on conflict (day) do update
    set seconds = engine_budget.seconds + greatest(0.0, p_seconds),
        updated_at = now()
  returning seconds into v_seconds;
  return v_seconds;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.claim_waiting_room(p_player_id text, p_player_name text, p_time_control_ms integer, p_increment_ms integer, p_match_any_time_control boolean DEFAULT false, p_exclude_room_id text DEFAULT NULL::text, p_client_id text DEFAULT NULL::text, p_player_rating integer DEFAULT NULL::integer)
 RETURNS TABLE(out_room_id text, out_version integer, out_color text, out_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_candidate public.games;
  v_player jsonb;
begin
  v_player := jsonb_build_object('id', p_player_id, 'name', p_player_name);

  select * into v_candidate
    from public.games g
   where g.status = 'waiting'
     and g.black_player_id is null
     and (
       (
         g.matchmaking_open
         and (
           p_match_any_time_control
           or (g.time_control_ms = p_time_control_ms and g.increment_ms = p_increment_ms)
         )
       )
       or (
         g.lobby_open
         and g.opponent_is_bot = false
         and g.correspondence = false
         and p_match_any_time_control = false
         and g.time_control_ms = p_time_control_ms
         and g.increment_ms = p_increment_ms
       )
     )
     and (
       g.matchmaking_expires_at is null
       or g.matchmaking_expires_at > now()
     )
     and (p_exclude_room_id is null or g.room_id <> p_exclude_room_id)
     and (
       p_client_id is null
       or not exists (
         select 1
           from public.game_sessions s
          where s.room_id = g.room_id
            and s.client_id = p_client_id
       )
     )
   order by
     case
       when p_player_rating is null then 0
       else abs(public.seat_rating(g.room_id, 'white') - p_player_rating)
     end,
     g.created_at
   for update skip locked
   limit 1;

  if v_candidate.room_id is null then
    return;
  end if;

  if v_candidate.white_player_id is null then
    update public.games
       set white_player    = v_player,
           white_player_id = p_player_id,
           version         = version + 1,
           updated_at      = now()
     where room_id = v_candidate.room_id
       and version = v_candidate.version
    returning * into v_candidate;
  else
    update public.games
       set black_player          = v_player,
           black_player_id       = p_player_id,
           status                = 'active',
           active_since          = now(),
           matchmaking_expires_at = null,
           version               = version + 1,
           updated_at            = now()
     where room_id = v_candidate.room_id
       and version = v_candidate.version
    returning * into v_candidate;
  end if;

  if v_candidate.room_id is null then
    return;
  end if;

  if v_candidate.status = 'active' then
    insert into public.game_first_move (room_id, started_at, seconds)
    values (
      v_candidate.room_id,
      now(),
      public.first_move_seconds(v_candidate.time_control_ms)
    )
    on conflict (room_id) do nothing;
  end if;

  return query
    select v_candidate.room_id,
           v_candidate.version,
           case when v_candidate.white_player_id = p_player_id then 'white' else 'black' end,
           v_candidate.status;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.close_idle_bot_games(p_idle_after interval DEFAULT '00:30:00'::interval, p_batch_limit integer DEFAULT 500)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with idle as (
    select g.room_id
      from public.games g
     where coalesce(g.opponent_is_bot, false)
       and g.status = 'active'
       -- `game_sessions.last_seen_at` is rewritten by every authenticated poll, so a
       -- closed tab stops refreshing it and a page left open does not. The bot has no
       -- session of its own; the player's poll is the liveness signal.
       and not exists (
         select 1
           from public.game_sessions s
          where s.room_id = g.room_id
            and s.last_seen_at > now() - greatest(
                  coalesce(p_idle_after, interval '30 minutes'),
                  interval '1 minute'
                )
       )
     order by g.updated_at
     limit greatest(coalesce(p_batch_limit, 500), 1)
  ),
  closed as (
    update public.games g
       set status = 'draw',
           winner = null,
           draw_reason = 'aborted: idle bot game',
           updated_at = now()
      from idle
     where g.room_id = idle.room_id
    returning g.room_id
  )
  select count(*)::integer from closed;
$function$
;
CREATE OR REPLACE FUNCTION public.close_previous_bot_games(p_client_id text, p_except_room_id text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with closed as (
    update public.games g
       set status = 'draw',
           winner = null,
           draw_reason = coalesce(g.draw_reason, 'aborted: replaced by a new bot game'),
           updated_at = now()
      from public.game_sessions s
     where s.room_id = g.room_id
       and s.client_id = p_client_id
       and coalesce(g.opponent_is_bot, false)
       and g.status = 'active'
       and g.room_id is distinct from p_except_room_id
    returning g.room_id
  )
  select count(*)::integer from closed;
$function$
;
CREATE OR REPLACE FUNCTION public.close_stale_games(p_abandoned_after interval DEFAULT '24:00:00'::interval, p_batch_limit integer DEFAULT 500)
 RETURNS TABLE(closed_waiting integer, closed_flag_fall integer, closed_abandoned integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with candidates as (
    select
      g.room_id,
      case
        when g.status = 'waiting' then 'waiting'
        when not coalesce(g.opponent_is_bot, false)
          and g.turn is not null
          and coalesce(
                case when g.turn = 'white' then g.white_time_ms else g.black_time_ms end, 0
              ) - (
                extract(epoch from (now() - coalesce(g.active_since, g.updated_at))) * 1000
              )::bigint <= 0
          then 'flag'
        else 'abandoned'
      end as kind
    from public.games g
    where g.status in ('waiting', 'active')
      -- A bot game is never closed by this sweep: it has no clock to flag, and it is
      -- kept open so the ladder can offer it back after the tab was closed.
      and not coalesce(g.opponent_is_bot, false)
      and (
        (
          g.status = 'waiting'
          and coalesce(
                g.matchmaking_expires_at,
                g.updated_at + interval '10 minutes'
              ) < now()
        )
        or (
          g.status = 'active'
          and (
            (
              g.turn is not null
              and coalesce(
                    case when g.turn = 'white' then g.white_time_ms else g.black_time_ms end, 0
                  ) - (
                    extract(epoch from (now() - coalesce(g.active_since, g.updated_at))) * 1000
                  )::bigint <= 0
            )
            or g.updated_at < now() - p_abandoned_after
          )
        )
      )
    order by g.updated_at
    limit greatest(coalesce(p_batch_limit, 500), 1)
  ),
  closed as (
    update public.games g
       set status = 'timeout',
           winner = case
                      when c.kind = 'flag' and g.turn = 'white' then 'black'
                      when c.kind = 'flag' and g.turn = 'black' then 'white'
                      else null
                    end,
           draw_reason = coalesce(
             g.draw_reason,
             case c.kind
               when 'waiting' then 'aborted: no opponent joined'
               when 'flag' then 'flag fell'
               else 'abandoned'
             end
           ),
           updated_at = now()
      from candidates c
     where g.room_id = c.room_id
    returning c.kind
  )
  select
    count(*) filter (where kind = 'waiting')::integer,
    count(*) filter (where kind = 'flag')::integer,
    count(*) filter (where kind = 'abandoned')::integer
  from closed;
$function$
;
CREATE OR REPLACE FUNCTION public.consume_daily_usage(p_identity text, p_feature text, p_limit integer, p_event_id text DEFAULT NULL::text)
 RETURNS TABLE(allowed boolean, used integer, max_allowed integer, reset_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_day date := (now() at time zone 'Asia/Tehran')::date;
  v_used integer;
  v_reset timestamptz := ((v_day + 1)::timestamp at time zone 'Asia/Tehran');
begin
  if p_identity is null or length(trim(p_identity)) = 0
     or p_feature is null or length(trim(p_feature)) = 0 then
    raise exception 'identity and feature are required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_identity || ':' || p_feature || ':' || v_day::text, 0)
  );

  -- A repeated event is the same use, not another one. This is how the key's
  -- continuation searches share the one key the reader pressed.
  if p_event_id is not null and length(p_event_id) > 0 then
    if exists (
      select 1
      from public.daily_usage_events e
      where e.identity = p_identity
        and e.feature = p_feature
        and e.event_id = p_event_id
        and e.day = v_day
    ) then
      select du.used into v_used
      from public.daily_usage du
      where du.identity = p_identity and du.feature = p_feature and du.day = v_day;

      return query
        select true, coalesce(v_used, 0), greatest(coalesce(p_limit, 0), 0), v_reset;
      return;
    end if;
  end if;

  if coalesce(p_limit, 0) < 1 then
    return query select false, 0, 0, v_reset;
    return;
  end if;

  select du.used into v_used
  from public.daily_usage du
  where du.identity = p_identity and du.feature = p_feature and du.day = v_day;

  if coalesce(v_used, 0) >= p_limit then
    return query select false, coalesce(v_used, 0), p_limit, v_reset;
    return;
  end if;

  v_used := coalesce(v_used, 0) + 1;

  insert into public.daily_usage (identity, feature, day, used, updated_at)
  values (p_identity, p_feature, v_day, v_used, now())
  on conflict (identity, feature, day) do update
    set used = excluded.used,
        updated_at = now();

  if p_event_id is not null and length(p_event_id) > 0 then
    insert into public.daily_usage_events (identity, feature, event_id, day)
    values (p_identity, p_feature, p_event_id, v_day)
    on conflict do nothing;
  end if;

  return query select true, v_used, p_limit, v_reset;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_game(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text DEFAULT 'waiting'::text, p_matchmaking_open boolean DEFAULT false, p_matchmaking_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_opponent_is_bot boolean DEFAULT false, p_bot_rating integer DEFAULT NULL::integer, p_white_player jsonb DEFAULT NULL::jsonb, p_black_player jsonb DEFAULT NULL::jsonb, p_white_player_id text DEFAULT NULL::text, p_black_player_id text DEFAULT NULL::text, p_lobby_open boolean DEFAULT false, p_correspondence boolean DEFAULT false)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  insert into public.games (
    room_id, status, fen, time_control_ms, increment_ms,
    white_time_ms, black_time_ms,
    white_player, black_player, white_player_id, black_player_id,
    active_since, matchmaking_open, matchmaking_expires_at,
    opponent_is_bot, bot_rating, lobby_open, correspondence
  )
  values (
    p_room_id, p_status, p_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms,
    p_white_player, p_black_player, p_white_player_id, p_black_player_id,
    case when p_status = 'active' then now() else null end,
    coalesce(p_matchmaking_open, false),
    p_matchmaking_expires_at,
    coalesce(p_opponent_is_bot, false),
    p_bot_rating,
    coalesce(p_lobby_open, false),
    coalesce(p_correspondence, false)
  )
  on conflict (room_id) do update
    set updated_at = now(),
        matchmaking_open = coalesce(excluded.matchmaking_open, false),
        matchmaking_expires_at = excluded.matchmaking_expires_at,
        opponent_is_bot = coalesce(excluded.opponent_is_bot, false),
        bot_rating = excluded.bot_rating,
        lobby_open = coalesce(excluded.lobby_open, false),
        correspondence = coalesce(excluded.correspondence, false)
  returning * into v_game;

  return v_game;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_game_session(p_token text, p_room_id text, p_player_id text, p_player_name text, p_color text, p_client_id text DEFAULT ''::text)
 RETURNS game_sessions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_session public.game_sessions;
begin
  insert into public.game_sessions (
    token_hash, room_id, player_id, player_name, color, client_id
  )
  values (
    public.token_hash(p_token), p_room_id, p_player_id, p_player_name, p_color, coalesce(p_client_id, '')
  )
  on conflict (token_hash) do update
    set room_id     = excluded.room_id,
        player_id   = excluded.player_id,
        player_name = excluded.player_name,
        color       = excluded.color,
        last_seen_at = now()
  returning * into v_session;

  return v_session;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.create_game_with_start_fen(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text DEFAULT 'waiting'::text, p_matchmaking_open boolean DEFAULT false, p_opponent_is_bot boolean DEFAULT false, p_white_player jsonb DEFAULT NULL::jsonb, p_black_player jsonb DEFAULT NULL::jsonb, p_white_player_id text DEFAULT NULL::text, p_black_player_id text DEFAULT NULL::text, p_start_fen text DEFAULT NULL::text)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  return public.create_game(
    p_room_id              => p_room_id,
    p_fen                  => p_fen,
    p_time_control_ms      => p_time_control_ms,
    p_increment_ms         => p_increment_ms,
    p_status               => p_status,
    p_matchmaking_open     => p_matchmaking_open,
    p_opponent_is_bot      => p_opponent_is_bot,
    p_white_player         => p_white_player,
    p_black_player         => p_black_player,
    p_white_player_id      => p_white_player_id,
    p_black_player_id      => p_black_player_id
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.db_clock_ms()
 RETURNS double precision
 LANGUAGE sql
AS $function$
  select extract(epoch from clock_timestamp()) * 1000.0
$function$
;
CREATE OR REPLACE FUNCTION public.expire_first_move_timer(p_room_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_found boolean := false;
begin
  update public.game_first_move
     set started_at = now() - make_interval(secs => seconds)
   where room_id = p_room_id
     and cleared_at is null
     and aborted_at is null;
  v_found := found;
  return v_found;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.finish_game(p_room_id text, p_winner text DEFAULT NULL::text, p_draw_reason text DEFAULT NULL::text, p_status text DEFAULT 'checkmate'::text)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  update public.games
     set status      = coalesce(p_status, 'checkmate'),
         winner      = p_winner,
         draw_reason = p_draw_reason,
         draw_offer  = null,
         -- stopping the clock is the entire point of finishing
         active_since = null,
         version      = version + 1,
         updated_at   = clock_timestamp()
   where room_id = p_room_id
  returning * into v_game;

  return v_game;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.first_move_seconds(p_time_control_ms integer)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when p_time_control_ms < 10 * 60000 then 15
    else 60
  end;
$function$
;
CREATE OR REPLACE FUNCTION public.first_move_state(p_room_id text)
 RETURNS TABLE(ms_left integer, seconds integer, aborted boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    case
      when f.room_id is null then null
      when f.cleared_at is not null or f.aborted_at is not null then null
      else greatest(
             0,
             (extract(epoch from ((f.started_at + make_interval(secs => f.seconds)) - now())) * 1000)::integer
           )
    end,
    f.seconds,
    coalesce(f.aborted_at is not null, false)
  from (select 1) as _seed
  left join public.game_first_move f on f.room_id = p_room_id;
$function$
;
CREATE OR REPLACE FUNCTION public.games_count_moves()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.san is null or new.san = '' then
    return null;
  end if;
  update public.games
     set move_count = move_count + 1
   where room_id = new.room_id;
  return null;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.get_category_rating_history(p_player_key text, p_days integer DEFAULT 30)
 RETURNS TABLE(category text, rating integer, recorded_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select h.category::text, h.rating::integer, h.recorded_at
  from public.player_category_rating_history as h
  where h.player_key = p_player_key
    and h.recorded_at >= now() - make_interval(days => coalesce(p_days, 30))
  order by h.recorded_at
$function$
;
CREATE OR REPLACE FUNCTION public.get_category_ratings(p_player_key text)
 RETURNS TABLE(category text, rating integer, games_played integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select c.category::text,
         coalesce(r.rating, 1200)::integer as rating,
         coalesce(r.games_played, 0)::integer as games_played
  from (values ('bullet'::text), ('blitz'::text), ('rapid'::text), ('daily'::text)) as c(category)
  left join public.player_category_ratings as r
    on r.player_key = p_player_key
   and r.category = c.category
$function$
;
CREATE OR REPLACE FUNCTION public.get_profile_views(p_player_key text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(*) from profile_views where profile_key = p_player_key;
$function$
;
CREATE OR REPLACE FUNCTION public.get_puzzle_rating(p_player_key text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'rating', coalesce(s.rating, 1500),
    'deviation', coalesce(s.deviation, 200),
    'volatility', coalesce(s.volatility, 0.06),
    'solvedCount', coalesce(s.solved_count, 0),
    'attemptCount', coalesce(s.attempt_count, 0),
    'streak', coalesce(s.streak, 0),
    'bestStreak', coalesce(s.best_streak, 0),
    'lastPlayedAt', s.last_played_at,
    -- True while the number is still moving enough to be worth not trusting.
    'provisional', coalesce(s.deviation, 200) > 80
  )
  from (select 1) as _
  left join public.puzzle_ratings s
    on s.player_key = public.puzzle_player_key(p_player_key);
$function$
;
CREATE OR REPLACE FUNCTION public.get_puzzle_stats(p_profile_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'rating', coalesce(s.rating, 1200),
    'deviation', coalesce(s.deviation, 200),
    'solvedCount', coalesce(s.solved_count, 0),
    'attemptCount', coalesce(s.attempt_count, 0),
    'streak', coalesce(s.streak, 0),
    'bestStreak', coalesce(s.best_streak, 0),
    'lastPlayedAt', s.last_played_at,
    'accuracy', case
      when coalesce(s.attempt_count, 0) = 0 then 0
      else round((s.solved_count::double precision / s.attempt_count) * 100)
    end,
    'difficultyBreakdown', coalesce((
      select jsonb_agg(jsonb_build_object('difficulty', d.difficulty, 'solved', d.solved) order by d.difficulty)
      from (
        select pz.difficulty, count(*)::int as solved
        from public.puzzle_progress pp
        join public.puzzles pz on pz.id = pp.puzzle_id
        where pp.profile_id = p_profile_id and pp.solved
        group by pz.difficulty
      ) d
    ), '[]'::jsonb),
    'themeBreakdown', coalesce((
      select jsonb_agg(jsonb_build_object('theme', t.theme, 'solved', t.solved) order by t.solved desc, t.theme)
      from (
        select theme, count(*)::int as solved
        from public.puzzle_progress pp
        join public.puzzles pz on pz.id = pp.puzzle_id
        cross join unnest(pz.themes) as theme
        where pp.profile_id = p_profile_id and pp.solved
        group by theme
      ) t
      limit 12
    ), '[]'::jsonb),
    'recentAttempts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'puzzleId', a.puzzle_id,
        'solved', a.solved,
        'hintUsed', a.hint_used,
        'elapsedMs', a.elapsed_ms,
        'puzzleRating', a.puzzle_rating,
        'ratingDelta', a.rating_delta,
        'createdAt', a.created_at
      ) order by a.created_at desc)
      from (
        select * from public.puzzle_attempts
        where profile_id = p_profile_id
        order by created_at desc
        limit 20
      ) a
    ), '[]'::jsonb)
  )
  from (select 1) as _
  left join public.puzzle_player_stats s on s.profile_id = p_profile_id;
$function$
;
CREATE OR REPLACE FUNCTION public.get_rating(p_player_key text)
 RETURNS TABLE(rating integer, games_played integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with normalized as (
    select case
      when p_player_key like 'u:%' or p_player_key like 'g:%' then substr(p_player_key, 3)
      else p_player_key
    end as bare_key
  ), key as (
    select
      case when bare_key like 'u:%' then substr(bare_key, 3) else bare_key end as id
    from normalized
  )
  select rating, games_played
  from (
    select p.rating, p.games_played
      from key k
      join public.profiles p on p.rating_key = k.id
    union all
    select g.rating, g.games_played
      from key k
      join public.guest_ratings g on g.client_id = k.id
  ) t
  limit 1;
$function$
;
CREATE OR REPLACE FUNCTION public.increment_feature_usage(p_feature text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  insert into feature_usage (feature, uses) values (p_feature, 1)
  on conflict (feature) do update
    set uses = feature_usage.uses + 1,
        last_used_at = now();
$function$
;
CREATE OR REPLACE FUNCTION public.increment_reports_received(p_player_key text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  insert into public.player_strength_profiles (player_key, reports_received)
  values (p_player_key, 1)
  on conflict (player_key) do update
    set reports_received = public.player_strength_profiles.reports_received + 1,
        updated_at = now();
$function$
;
CREATE OR REPLACE FUNCTION public.is_persian(text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE STRICT
AS $function$
  select $1 ~ '[؀-ۿ]';
$function$
;
CREATE OR REPLACE FUNCTION public.issue_warning(p_player_key text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  insert into public.player_strength_profiles (
    player_key, warnings_issued, last_warned_at, updated_at
  )
  values (p_player_key, 1, now(), now())
  on conflict (player_key) do update
    set warnings_issued = public.player_strength_profiles.warnings_issued + 1,
        last_warned_at = now(),
        updated_at = now()
  returning warnings_issued into v_count;

  return v_count;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.join_game(p_room_id text, p_player jsonb, p_player_id text, p_expected_version integer)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
  v_white_id text;
  v_black_id text;
  v_white jsonb;
  v_black jsonb;
  v_seated boolean := false;
  v_now_active boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_game
    from public.games g
   where g.room_id = p_room_id
     and g.version = p_expected_version
   for update;

  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  if v_game.lobby_open
     and v_game.status = 'waiting'
     and v_game.matchmaking_expires_at is not null
     and v_game.matchmaking_expires_at <= now() then
    raise exception 'LOBBY_REQUEST_EXPIRED' using errcode = 'P0001';
  end if;

  v_white_id := v_game.white_player_id;
  v_black_id := v_game.black_player_id;
  v_white    := v_game.white_player;
  v_black    := v_game.black_player;

  if v_white_id = p_player_id then
    v_white := p_player;
    v_seated := true;
  elsif v_black_id = p_player_id then
    v_black := p_player;
    v_seated := true;
  elsif v_white_id is null then
    v_white_id := p_player_id;
    v_white    := p_player;
    v_seated   := true;
  elsif v_black_id is null then
    v_black_id := p_player_id;
    v_black    := p_player;
    v_seated   := true;
  end if;

  if not v_seated then
    raise exception 'ROOM_FULL' using errcode = 'P0001';
  end if;

  v_now_active := v_white_id is not null and v_black_id is not null;

  update public.games
     set white_player    = v_white,
         black_player    = v_black,
         white_player_id = v_white_id,
         black_player_id = v_black_id,
         status = case when v_now_active then 'active' else 'waiting' end,
         active_since = case
                          when v_now_active and active_since is null then now()
                          when v_white_id is null or v_black_id is null then null
                          else active_since
                        end,
         matchmaking_expires_at = case when v_now_active then null else matchmaking_expires_at end,
         version    = version + 1,
         updated_at = now()
   where room_id = p_room_id
  returning * into v_game;

  if v_now_active and v_game.status = 'active' and not v_game.correspondence then
    insert into public.game_first_move (room_id, started_at, seconds)
    values (p_room_id, now(), public.first_move_seconds(v_game.time_control_ms))
    on conflict (room_id) do nothing;
  end if;

  return v_game;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.list_lobby_games(p_limit integer DEFAULT 50, p_client_id text DEFAULT NULL::text, p_correspondence boolean DEFAULT false)
 RETURNS TABLE(out_room_id text, out_player_name text, out_time_control_ms integer, out_increment_ms integer, out_created_at timestamp with time zone, out_is_own boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from public.games g
   where g.lobby_open
     and g.status = 'waiting'
     and g.matchmaking_expires_at is not null
     and g.matchmaking_expires_at <= now();

  return query
  select
    g.room_id,
    coalesce(g.white_player ->> 'name', ''),
    g.time_control_ms,
    g.increment_ms,
    g.created_at,
    exists (
      select 1
      from public.game_sessions s
      where s.room_id = g.room_id
        and s.color = 'white'
        and (
          p_client_id is not null
          and s.client_id is not null
          and s.client_id = p_client_id
        )
    )
  from public.games g
  where g.lobby_open
    and g.status = 'waiting'
    and not g.opponent_is_bot
    and g.black_player_id is null
    and g.correspondence is not distinct from coalesce(p_correspondence, false)
  order by g.created_at desc
  limit greatest(1, least(p_limit, 200));
end;
$function$
;
CREATE OR REPLACE FUNCTION public.list_open_bot_games(p_client_id text, p_limit integer DEFAULT 5)
 RETURNS TABLE(room_id text, bot_rating integer, opponent_name text, ply integer, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select
    g.room_id,
    g.bot_rating,
    g.black_player ->> 'name',
    (select count(*)::integer from public.game_moves m where m.room_id = g.room_id),
    g.updated_at
  from public.games g
  join public.game_sessions s
    on s.room_id = g.room_id
   and s.client_id = p_client_id
 where coalesce(g.opponent_is_bot, false)
   and (
     g.status = 'active'
     or (g.status = 'draw' and g.draw_reason = 'aborted: idle bot game')
   )
   and s.color = 'white'
 group by g.room_id, g.bot_rating, g.black_player, g.updated_at, g.status
 -- A live game is what the player is actually playing; a paused one is offered only
 -- when there is no live game to continue.
 order by (g.status = 'active') desc, g.updated_at desc
 limit greatest(coalesce(p_limit, 5), 1);
$function$
;
CREATE OR REPLACE FUNCTION public.mark_game_ended()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  -- Guarded on the transition rather than on the new status alone, so a chat message or a
  -- rematch offer arriving on an already-finished game does not keep pushing the date
  -- forward.
  if new.status in ('checkmate', 'draw', 'timeout')
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and new.ended_at is null then
    new.ended_at := coalesce(new.updated_at, now());
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.pick_lichess_puzzle(p_difficulty integer DEFAULT NULL::integer, p_themes text[] DEFAULT '{}'::text[], p_exclude_ids text[] DEFAULT '{}'::text[], p_profile_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 1)
 RETURNS SETOF puzzles
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with settings as (
    select
      greatest(1, least(5, coalesce(p_difficulty, 3))) as level,
      case greatest(1, least(5, coalesce(p_difficulty, 3)))
        when 1 then 900
        when 2 then 1350
        when 3 then 1700
        when 4 then 2050
        else 2400
      end as target,
      case greatest(1, least(5, coalesce(p_difficulty, 3)))
        when 1 then 260
        when 2 then 220
        when 3 then 220
        when 4 then 220
        else 240
      end as spread
  ),
  pool as (
    select p.id, p.rating, p.nb_plays
    from public.puzzles p, settings s
    where p.difficulty = s.level
      and (
        coalesce(array_length(p_themes, 1), 0) = 0
        or p.themes && coalesce(p_themes, '{}'::text[])
      )
      and not (p.id = any (coalesce(p_exclude_ids, '{}'::text[])))
      and (
        p_profile_id is null
        or not exists (
          select 1
          from public.puzzle_progress pr
          where pr.profile_id = p_profile_id
            and pr.puzzle_id = p.id
            and pr.solved
        )
      )
  )
  select p.*
  from public.puzzles p, settings s
  where p.id in (
    select pool.id
    from pool, settings s2
    order by abs(pool.rating - s2.target) + random() * s2.spread
    limit greatest(1, least(20, coalesce(p_limit, 1)))
  )
  order by abs(p.rating - s.target) + random() * s.spread;
$function$
;
CREATE OR REPLACE FUNCTION public.popular_time_controls()
 RETURNS TABLE(time_control_ms integer, increment_ms integer, games bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    g.time_control_ms,
    g.increment_ms,
    count(*) as games
  from games g
  where g.status <> 'waiting'
  group by g.time_control_ms, g.increment_ms
  order by games desc, time_control_ms asc
  limit 8;
$function$
;
CREATE OR REPLACE FUNCTION public.profile_id_from_lookup(p_lookup jsonb, p_key text)
 RETURNS uuid
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select nullif(p_lookup ->> p_key, '')::uuid;
$function$
;
CREATE OR REPLACE FUNCTION public.prune_abandoned_rooms(p_interval interval DEFAULT '24:00:00'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_removed integer;
begin
  -- Only rooms nobody finished. A finished game is the history this site keeps, and no
  -- interval is long enough to make deleting one of those the right answer.
  delete from public.games g
   where g.status in ('waiting', 'active')
     and g.updated_at < now() - p_interval;

  get diagnostics v_removed = row_count;
  return v_removed;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.prune_client_events(p_retain_days integer DEFAULT 30)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.prune_client_events_batch(p_retain_days, 10000);
$function$
;
CREATE OR REPLACE FUNCTION public.prune_client_events_batch(p_retain_days integer DEFAULT 30, p_batch_size integer DEFAULT 2000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  removed integer;
  batch_size integer := greatest(1, least(coalesce(p_batch_size, 2000), 10000));
begin
  delete from public.client_events
   where id in (
     select id
       from public.client_events
      where created_at < now() - make_interval(days => greatest(1, coalesce(p_retain_days, 30)))
      order by created_at, id
      limit batch_size
   );
  get diagnostics removed = row_count;
  return removed;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.prune_daily_usage()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from public.daily_usage where day < (current_date - 35);
  delete from public.daily_usage_events where day < (current_date - 35);
$function$
;
CREATE OR REPLACE FUNCTION public.prune_engine_budget()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  delete from engine_budget
    where day < (now() at time zone 'utc')::date - interval '35 days';
$function$
;
CREATE OR REPLACE FUNCTION public.prune_stale_games(p_interval interval DEFAULT '06:00:00'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_removed integer;
begin
  delete from public.games g
   where (g.status in ('waiting', 'checkmate', 'draw', 'timeout')
          and g.updated_at < now() - p_interval
          and not (g.status = 'waiting' and g.correspondence))
      or (g.lobby_open
          and g.status = 'waiting'
          and g.matchmaking_expires_at is not null
          and g.matchmaking_expires_at <= now());

  get diagnostics v_removed = row_count;
  return v_removed;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.puzzle_glicko_f(p_x double precision, p_delta double precision, p_phi double precision, p_a double precision, p_v double precision)
 RETURNS double precision
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select
    (exp(p_x) * (p_delta * p_delta - p_phi * p_phi - p_v - exp(p_x)))
      / (2 * power(p_phi * p_phi + p_v + exp(p_x), 2))
    - (p_x - p_a) / (0.75 * 0.75);
$function$
;
CREATE OR REPLACE FUNCTION public.puzzle_glicko_update(p_rating double precision, p_deviation double precision, p_volatility double precision, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_score double precision, p_idle_periods double precision DEFAULT 0)
 RETURNS TABLE(rating integer, deviation double precision, volatility double precision, expected double precision)
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  v_scale      constant double precision := 173.7178;
  v_tau        constant double precision := 0.75;
  v_mu         double precision := (p_rating - 1500) / v_scale;
  v_phi        double precision := greatest(p_deviation, 1) / v_scale;
  v_mu_j       double precision := (p_puzzle_rating - 1500) / v_scale;
  v_phi_j      double precision := greatest(p_puzzle_deviation, 1) / v_scale;
  v_g          double precision;
  v_e          double precision;
  v_v          double precision;
  v_delta      double precision;
  v_sigma      double precision;
  v_phi_star   double precision;
  v_phi_new    double precision;
  v_mu_new     double precision;
  -- Volatility solve
  v_a          double precision := ln(p_volatility * p_volatility);
  v_big_a      double precision := v_a;
  v_big_b      double precision;
  v_f_a        double precision;
  v_f_b        double precision;
  v_c          double precision;
  v_f_c        double precision;
  v_k          integer;
begin
  -- g collapses to 1 as the puzzle becomes well determined, which is what makes
  -- E the plain logistic curve for a mature puzzle.
  v_g := 1 / sqrt(1 + 3 * v_phi_j * v_phi_j / (pi() * pi()));
  v_e := 1 / (1 + exp(-v_g * (v_mu - v_mu_j)));
  -- Clamped away from 0 and 1 for the same reason as in the TypeScript: a huge
  -- rating gap underflows the logistic curve to exactly 1 in double precision,
  -- and v below would divide by zero.
  v_e := least(1 - 1e-9, greatest(1e-9, v_e));

  -- v is the information this one result carried. It peaks at an expected score
  -- of 0.5 and vanishes for a result nobody was surprised by, which is exactly
  -- when a rating should not move.
  v_v := 1 / (v_g * v_g * v_e * (1 - v_e));
  v_delta := v_v * v_g * (p_score - v_e);

  -- Glickman's step 5: the volatility itself, solved by the bisection-then-
  -- secant iteration. The starting bracket differs by which side of the
  -- discriminant the answer lands on.
  if v_delta * v_delta > v_phi * v_phi + v_v then
    v_big_b := ln(v_delta * v_delta - v_phi * v_phi - v_v);
  else
    v_k := 1;
    v_big_b := v_a - v_k * abs(v_tau);
    while (
      select public.puzzle_glicko_f(v_big_b, v_delta, v_phi, v_a, v_v)
    ) < 0 loop
      v_k := v_k + 1;
      v_big_b := v_a - v_k * abs(v_tau);
    end loop;
  end if;

  v_f_a := public.puzzle_glicko_f(v_big_a, v_delta, v_phi, v_a, v_v);
  v_f_b := public.puzzle_glicko_f(v_big_b, v_delta, v_phi, v_a, v_v);
  while abs(v_big_a - v_big_b) > 1e-6 loop
    v_c := v_big_a + ((v_big_a - v_big_b) * v_f_a) / (v_f_b - v_f_a);
    v_f_c := public.puzzle_glicko_f(v_c, v_delta, v_phi, v_a, v_v);
    if v_f_c * v_f_b < 0 then
      v_big_a := v_big_b;
      v_f_a := v_f_b;
    else
      v_f_a := v_f_a / 2;
    end if;
    v_big_b := v_c;
    v_f_b := v_f_c;
  end loop;
  v_sigma := least(0.1, greatest(0.01, exp(v_big_a / 2)));

  -- Steps 6 to 8: the deviation grows with idle time and shrinks by the
  -- information the attempt carried.
  v_phi_star := sqrt(v_phi * v_phi + v_sigma * v_sigma * (1 + greatest(p_idle_periods, 0)));
  v_phi_new := 1 / sqrt(1 / (v_phi_star * v_phi_star) + 1 / v_v);
  v_mu_new := v_mu + v_phi_new * v_phi_new * v_g * (p_score - v_e);

  return query
  select
    greatest(600, least(3000, round(1500 + v_scale * v_mu_new)::integer))::integer,
    least(350, greatest(50, round(v_scale * v_phi_new)::integer))::double precision,
    v_sigma,
    v_e;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.puzzle_player_key(p_player_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_player_key is null then null
    when p_player_key like 'u:%' or p_player_key like 'g:%' then p_player_key
    else 'g:' || p_player_key
  end;
$function$
;
CREATE OR REPLACE FUNCTION public.puzzle_seen_ids(p_player_key text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(puzzle_id), '{}'::text[])
  from public.puzzle_seen
  where player_key = public.puzzle_player_key(p_player_key);
$function$
;
CREATE OR REPLACE FUNCTION public.read_engine_seconds()
 RETURNS numeric
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select seconds from engine_budget
     where day = (now() at time zone 'utc')::date),
    0.0)
$function$
;
CREATE OR REPLACE FUNCTION public.read_game_clock(p_room_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_row public.games;
  v_white_ms integer;
  v_black_ms integer;
  v_elapsed_ms double precision;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_row from public.games where room_id = p_room_id;
  if v_row.room_id is null
     or v_row.status <> 'active'
     or v_row.opponent_is_bot
     or v_row.active_since is null then
    return jsonb_build_object(
      'white_ms', null::int, 'black_ms', null::int, 'settled', null::jsonb
    );
  end if;

  v_elapsed_ms := greatest(
    0,
    ceil(extract(epoch from (now() - v_row.active_since)) * 1000)
  );
  if v_row.turn = 'white' then
    v_white_ms := greatest(0, floor(v_row.white_time_ms - v_elapsed_ms))::int;
    v_black_ms := v_row.black_time_ms;
  else
    v_white_ms := v_row.white_time_ms;
    v_black_ms := greatest(0, floor(v_row.black_time_ms - v_elapsed_ms))::int;
  end if;

  if (case when v_row.turn = 'white' then v_white_ms else v_black_ms end) > 0 then
    return jsonb_build_object(
      'white_ms', v_white_ms, 'black_ms', v_black_ms, 'settled', null::jsonb
    );
  end if;

  update public.games
     set white_time_ms  = case when v_row.turn = 'white' then 0 else white_time_ms end,
         black_time_ms  = case when v_row.turn = 'black' then 0 else black_time_ms end,
         status         = 'timeout',
         winner         = case when v_row.turn = 'white' then 'black' else 'white' end,
         draw_reason    = case when v_row.turn = 'white'
                               then 'White ran out of time'
                               else 'Black ran out of time' end,
         active_since   = null,
         version        = version + 1,
         updated_at     = clock_timestamp()
   where room_id = p_room_id
     and status = 'active'
  returning * into v_row;

  return jsonb_build_object(
    'white_ms',
      case when v_row.turn = 'white' then 0 else v_row.white_time_ms end,
    'black_ms',
      case when v_row.turn = 'black' then 0 else v_row.black_time_ms end,
    'settled', to_jsonb(v_row)
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.record_profile_view(p_profile_key text, p_viewer_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into profile_views (profile_key, viewer_key)
  values (p_profile_key, p_viewer_key)
  on conflict (profile_key, viewer_key, view_day) do nothing;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.record_puzzle_attempt(p_profile_id uuid, p_puzzle_id text, p_solved boolean DEFAULT false, p_elapsed_ms integer DEFAULT NULL::integer, p_hint_used boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_puzzle public.puzzles%rowtype;
  v_stats public.puzzle_player_stats%rowtype;
  v_rating_before integer;
  v_expected double precision;
  v_score double precision;
  v_k double precision;
  v_rating_after integer;
  v_delta integer;
  v_solved_count integer;
begin
  if p_profile_id is null then
    raise exception 'PROFILE_REQUIRED';
  end if;

  select * into v_puzzle from public.puzzles where id = p_puzzle_id;
  if not found then
    raise exception 'PUZZLE_NOT_FOUND';
  end if;

  insert into public.puzzle_player_stats (profile_id)
  values (p_profile_id)
  on conflict (profile_id) do nothing;

  select * into v_stats from public.puzzle_player_stats where profile_id = p_profile_id for update;

  v_rating_before := v_stats.rating;
  v_expected := 1.0 / (1.0 + power(10.0, (v_puzzle.rating::double precision - v_rating_before::double precision) / 400.0));
  v_score := case when p_solved then 1.0 else 0.0 end;
  if p_hint_used and p_solved then
    v_score := 0.6;
  end if;
  v_k := case when v_stats.attempt_count < 12 then 48.0 else 24.0 end;

  v_rating_after := greatest(400, least(3200, round(v_rating_before + v_k * (v_score - v_expected))::integer));
  v_delta := v_rating_after - v_rating_before;

  insert into public.puzzle_progress (profile_id, puzzle_id, solved, attempts, hint_used, elapsed_ms, rating_at_time, solved_at, updated_at)
  values (
    p_profile_id,
    p_puzzle_id,
    p_solved,
    1,
    p_hint_used,
    p_elapsed_ms,
    v_puzzle.rating,
    case when p_solved then now() else null end,
    now()
  )
  on conflict (profile_id, puzzle_id) do update
    set solved = public.puzzle_progress.solved or excluded.solved,
        attempts = public.puzzle_progress.attempts + 1,
        hint_used = public.puzzle_progress.hint_used or excluded.hint_used,
        elapsed_ms = excluded.elapsed_ms,
        rating_at_time = excluded.rating_at_time,
        solved_at = case
          when excluded.solved and public.puzzle_progress.solved_at is null then now()
          else public.puzzle_progress.solved_at
        end,
        updated_at = now();

  insert into public.puzzle_attempts (
    profile_id, puzzle_id, solved, attempts, hint_used, elapsed_ms,
    puzzle_rating, rating_before, rating_after, rating_delta
  )
  values (
    p_profile_id, p_puzzle_id, p_solved, 1, p_hint_used, p_elapsed_ms,
    v_puzzle.rating, v_rating_before, v_rating_after, v_delta
  );

  v_solved_count := v_stats.solved_count + case when p_solved then 1 else 0 end;

  update public.puzzle_player_stats
    set rating = v_rating_after,
        deviation = greatest(40, least(350, round(deviation * 0.94 + (v_puzzle.rating_deviation - deviation) * 0.06)::integer)),
        solved_count = v_solved_count,
        attempt_count = attempt_count + 1,
        streak = case when p_solved then streak + 1 else 0 end,
        best_streak = greatest(best_streak, case when p_solved then streak + 1 else 0 end),
        last_played_at = now(),
        updated_at = now()
    where profile_id = p_profile_id;

  return jsonb_build_object(
    'puzzleRating', v_puzzle.rating,
    'ratingBefore', v_rating_before,
    'ratingAfter', v_rating_after,
    'ratingDelta', v_delta,
    'expectedScore', round(v_expected::numeric, 4),
    'streak', case when p_solved then v_stats.streak + 1 else 0 end,
    'bestStreak', greatest(v_stats.best_streak, case when p_solved then v_stats.streak + 1 else 0 end),
    'solvedCount', v_solved_count,
    'attemptCount', v_stats.attempt_count + 1
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.reopen_bot_game(p_room_id text, p_client_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_room_id is null or p_room_id = '' or p_client_id is null or p_client_id = '' then
    return false;
  end if;

  perform 1
     from public.games g
    where g.room_id = p_room_id
      and coalesce(g.opponent_is_bot, false)
      and g.status = 'draw'
      and g.draw_reason = 'aborted: idle bot game'
      and exists (
        select 1
          from public.game_sessions s
         where s.room_id = g.room_id
           and s.client_id = p_client_id
           and s.color = 'white'
      )
     for update;

  if not found then
    return false;
  end if;

  update public.games
     set status = 'active',
         winner = null,
         draw_reason = null,
         ended_at = null,
         updated_at = now()
   where room_id = p_room_id;

  -- Reopening is the first sign of life after the pause. Without this the sweep
  -- still sees the same stale session and can pause the game again before the
  -- room's first poll refreshes it.
  update public.game_sessions
     set last_seen_at = now()
   where room_id = p_room_id
     and client_id = p_client_id;

  -- One live bot game per browser, the same rule choosing a new opponent follows.
  -- Resuming an older game is still choosing which game to play, and leaving the
  -- other one active would put two tables in the ladder's list with no way to tell
  -- which one a "continue" meant.
  update public.games g
     set status = 'draw',
         winner = null,
         draw_reason = coalesce(g.draw_reason, 'aborted: replaced by a new bot game'),
         updated_at = now()
    from public.game_sessions s
   where s.room_id = g.room_id
     and s.client_id = p_client_id
     and coalesce(g.opponent_is_bot, false)
     and g.status = 'active'
     and g.room_id <> p_room_id;

  return true;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.replace_profile_graph(p_users jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user jsonb;
  v_id text;
  v_auth uuid;
begin
  -- Serialize writers so two concurrent requests cannot clobber each other.
  perform pg_advisory_xact_lock(hashtext('replace_profile_graph'));

  -- Upsert every profile. auth_user_id is only ever set from a server-side
  -- call, so an existing non-null value is preserved rather than overwritten.
  for v_user in select * from jsonb_array_elements(coalesce(p_users, '[]'::jsonb))
  loop
    v_id := v_user ->> 'id';
    v_auth := nullif(v_user ->> 'authUserId', '')::uuid;

    if v_id is null or v_id = '' then
      continue;
    end if;

    insert into public.profiles (
      id, username, password_hash, auth_user_id, created_at, updated_at
    )
    values (
      v_id,
      v_user ->> 'username',
      v_user ->> 'password_hash',
      v_auth,
      coalesce(nullif(v_user ->> 'created_at', '')::timestamptz, now()),
      now()
    )
    on conflict (id) do update
      set username    = excluded.username,
          password_hash = excluded.password_hash,
          auth_user_id = coalesce(public.profiles.auth_user_id, excluded.auth_user_id),
          updated_at  = now();
  end loop;

  -- Drop profiles that disappeared from the snapshot.
  delete from public.profiles p
  where not exists (
    select 1
    from jsonb_array_elements(coalesce(p_users, '[]'::jsonb)) v
    where (v ->> 'id') = p.id
  );

  -- Rebuild the child rows for the surviving profiles.
  delete from public.friendships where true;
  delete from public.game_invites where true;
  delete from public.profile_notifications where true;

  for v_user in select * from jsonb_array_elements(coalesce(p_users, '[]'::jsonb))
  loop
    v_id := v_user ->> 'id';

    insert into public.friendships (profile_id, friend_username, status, created_at)
    select v_id, f ->> 'username', coalesce(f ->> 'status', 'accepted'), now()
    from jsonb_array_elements(coalesce(v_user -> 'friends', '[]'::jsonb)) f
    where exists (select 1 from public.profiles p where p.id = v_id);

    insert into public.game_invites (id, from_username, to_username, room_id, status, payload, created_at)
    select
      i ->> 'id',
      i ->> 'fromUsername',
      i ->> 'toUsername',
      i ->> 'roomId',
      coalesce(i ->> 'status', 'pending'),
      coalesce(i -> 'payload', '{}'::jsonb),
      now()
    from jsonb_array_elements(coalesce(v_user -> 'gameInvites', '[]'::jsonb)) i
    where exists (select 1 from public.profiles p where p.id = v_id);

    insert into public.profile_notifications (id, profile_id, kind, message, read, created_at)
    select
      n ->> 'id',
      v_id,
      n ->> 'kind',
      n ->> 'message',
      coalesce((n ->> 'read')::boolean, false),
      coalesce(nullif(n ->> 'created_at', '')::timestamptz, now())
    from jsonb_array_elements(coalesce(v_user -> 'notifications', '[]'::jsonb)) n
    where exists (select 1 from public.profiles p where p.id = v_id);
  end loop;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.resolve_game_session(p_room_id text, p_token text)
 RETURNS game_sessions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_session public.game_sessions;
begin
  if p_token is null or p_token = '' then
    raise exception 'UNAUTHORIZED' using errcode = '28000';
  end if;

  select * into v_session
    from public.game_sessions
   where token_hash = public.token_hash(p_token)
     and room_id = p_room_id;

  if v_session.token_hash is null then
    raise exception 'UNAUTHORIZED' using errcode = '28000';
  end if;

  update public.game_sessions set last_seen_at = now() where token_hash = v_session.token_hash;

  return v_session;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.save_news_rewrite(p_key text, p_title text, p_summary text, p_blocks jsonb, p_hero_image text DEFAULT NULL::text, p_byline text DEFAULT NULL::text, p_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_source text DEFAULT 'deepseek-browser'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  old_title text;
  old_summary text;
  old_blocks jsonb;
begin
  if p_key is null or btrim(p_key) = '' then
    raise exception 'key is required';
  end if;
  if p_title is null or btrim(p_title) = '' then
    raise exception 'title is required';
  end if;
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' then
    raise exception 'blocks must be a JSON array';
  end if;

  select title, summary
    into old_title, old_summary
    from public.news_articles
   where key = p_key
   for update;

  if not found then
    raise exception 'news article % not found', p_key;
  end if;

  select blocks_fa
    into old_blocks
    from public.news_article_bodies
   where key = p_key;

  update public.news_articles
     set title = p_title,
         summary = coalesce(p_summary, ''),
         rewritten_at = now(),
         rewrite_source = p_source
   where key = p_key;

  insert into public.news_article_bodies as body (
    key, title_fa, blocks_fa, hero_image, byline, published_at, rewritten_at, source,
    previous_title_fa, previous_summary_fa, previous_blocks_fa
  ) values (
    p_key, p_title, p_blocks, p_hero_image, p_byline, p_published_at, now(), p_source,
    old_title, old_summary, old_blocks
  )
  on conflict (key) do update set
    previous_title_fa = old_title,
    previous_summary_fa = old_summary,
    previous_blocks_fa = old_blocks,
    title_fa = excluded.title_fa,
    blocks_fa = excluded.blocks_fa,
    hero_image = excluded.hero_image,
    byline = excluded.byline,
    published_at = excluded.published_at,
    rewritten_at = now(),
    source = excluded.source;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.seat_rating(p_room_id text, p_color text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with seat as (
    select client_id
      from public.game_sessions
     where room_id = p_room_id and color = p_color
     order by created_at
     limit 1
  ), key as (
    select case
      when client_id like 'u:%' or client_id like 'g:%' then substr(client_id, 3)
      else client_id
    end as id
    from seat
  ), found as (
    select p.rating from key k join public.profiles p on p.rating_key = k.id
    union all
    select g.rating from key k join public.guest_ratings g on g.client_id = k.id
  )
  select coalesce((select rating from found limit 1), 1200);
$function$
;
CREATE OR REPLACE FUNCTION public.set_game_offer(p_room_id text, p_kind text, p_offer jsonb DEFAULT NULL::jsonb, p_expected_version integer DEFAULT NULL::integer)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  update public.games
     set draw_offer    = case when p_kind = 'draw' then p_offer else draw_offer end,
         rematch_offer = case when p_kind = 'rematch' then p_offer else rematch_offer end,
         version        = version + 1,
         updated_at     = clock_timestamp()
   where room_id = p_room_id
     and (p_expected_version is null or version = p_expected_version)
  returning * into v_game;

  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  return v_game;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.set_game_start_fen(p_room_id text, p_start_fen text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  update public.games
     set start_fen = coalesce(p_start_fen, start_fen),
         updated_at = now()
   where room_id = p_room_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.set_guest_starting_rating(p_client_id text, p_rating integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p_client_id is null or length(p_client_id) < 3 then
    return;
  end if;

  insert into public.guest_ratings (client_id, rating, games_played, updated_at)
  values (p_client_id, greatest(100, least(3000, p_rating)), 0, now())
  on conflict (client_id) do nothing;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.set_news_publication(rows jsonb, published boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  changed integer := 0;
begin
  update public.news_articles as article
     set approved_at = case
                          when published then
                            coalesce(article.approved_at, now())
                          else
                            null
                        end
   where article.key = any(
           select jsonb_array_elements_text(rows)
         )
     and (article.approved_at is null) <> (published is false);

  get diagnostics changed = row_count;
  return changed;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.start_first_move_timer(p_room_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_control integer;
begin
  select time_control_ms into v_control
    from public.games
   where room_id = p_room_id and status = 'active';

  if v_control is null then
    return;
  end if;

  insert into public.game_first_move (room_id, started_at, seconds)
  values (p_room_id, now(), public.first_move_seconds(v_control))
  on conflict (room_id) do nothing;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.submit_cheat_report(p_room_id text, p_reporter_key text, p_reported_key text, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  -- ROW_COUNT is an integer, not a boolean. A boolean variable here fails at
  -- runtime with "operator does not exist: boolean = integer" the first time an
  -- insert actually reaches this line.
  v_row_count integer;
begin
  insert into public.cheat_reports (room_id, reporter_key, reported_key, reason)
  values (p_room_id, p_reporter_key, p_reported_key, nullif(p_reason, ''))
  on conflict (room_id, reporter_key) do nothing;

  get diagnostics v_row_count = row_count;
  if v_row_count = 0 then
    return false;
  end if;

  insert into public.player_strength_profiles (player_key, reports_received)
  values (p_reported_key, 1)
  on conflict (player_key) do update
    set reports_received = public.player_strength_profiles.reports_received + 1,
        updated_at = now();

  return true;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.token_hash(p_token text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$function$
;
CREATE OR REPLACE FUNCTION public.unaccepted_quick_matches()
 RETURNS TABLE(room_id text, player_id text, player_name text, time_control_ms integer, increment_ms integer, requested_at timestamp with time zone, closed_at timestamp with time zone, still_waiting boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    g.room_id,
    g.white_player_id,
    g.white_player->>'name',
    g.time_control_ms,
    g.increment_ms,
    g.created_at,
    case when g.status = 'waiting' then null else g.updated_at end,
    g.status = 'waiting'
  from games g
  where g.matchmaking_open
    and coalesce(g.opponent_is_bot, false) = false
    and (
      (g.status = 'waiting' and g.matchmaking_expires_at < now())
      or (
        g.status <> 'waiting'
        and g.draw_reason = 'aborted: no opponent joined'
      )
    )
  order by g.created_at desc
  limit 300;
$function$
;
CREATE OR REPLACE FUNCTION public.undo_news_rewrite(p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  prev_title text;
  prev_summary text;
  prev_blocks jsonb;
begin
  select previous_title_fa, previous_summary_fa, previous_blocks_fa
    into prev_title, prev_summary, prev_blocks
    from public.news_article_bodies
   where key = p_key
   for update;

  if not found or prev_title is null then
    return false;
  end if;

  update public.news_articles
     set title = prev_title,
         summary = coalesce(prev_summary, ''),
         rewritten_at = case when prev_blocks is null then null else now() end,
         rewrite_source = case when prev_blocks is null then null else 'restored' end
   where key = p_key;

  if prev_blocks is null then
    delete from public.news_article_bodies where key = p_key;
  else
    update public.news_article_bodies
       set title_fa = prev_title,
           blocks_fa = prev_blocks,
           previous_title_fa = null,
           previous_summary_fa = null,
           previous_blocks_fa = null,
           rewritten_at = now(),
           source = 'restored'
     where key = p_key;
  end if;

  return true;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.update_news_translations(rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  changed integer := 0;
begin
  with incoming as (
    select
      (entry->>'key') as key,
      (entry->>'title') as title,
      coalesce(entry->>'summary', '') as summary
    from jsonb_array_elements(rows) as entry
  )
  update public.news_articles as article
     set title = incoming.title,
         summary = incoming.summary
    from incoming
   where article.key = incoming.key
     and not public.is_persian(article.title)
     and public.is_persian(incoming.title);

  get diagnostics changed = row_count;
  return changed;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.void_game_rating(p_room_id text, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games%rowtype;
  v_white_raw text;
  v_black_raw text;
  v_white_key text;
  v_black_key text;
  v_category text;
begin
  select * into v_game from public.games where room_id = p_room_id for update;
  if not found then
    return false;
  end if;

  if v_game.rating_voided or not v_game.rated_applied then
    return false;
  end if;

  select
    max(case when color = 'white' then client_id end),
    max(case when color = 'black' then client_id end)
  into v_white_raw, v_black_raw
  from public.game_sessions
  where room_id = p_room_id;

  v_white_key := case
    when v_white_raw is null then null
    when v_white_raw like 'u:%' or v_white_raw like 'g:%' then v_white_raw
    else 'g:' || v_white_raw
  end;
  v_black_key := case
    when v_black_raw is null then null
    when v_black_raw like 'u:%' or v_black_raw like 'g:%' then v_black_raw
    else 'g:' || v_black_raw
  end;

  v_category := case
    when v_game.correspondence then 'daily'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 180000 then 'bullet'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 600000 then 'blitz'
    else 'rapid'
  end;

  if v_white_key is not null and v_black_key is not null then
    if v_white_key like 'u:%' then
      update public.profiles
         set rating = rating - coalesce(v_game.rating_white_delta, 0),
             games_played = greatest(0, games_played - 1)
       where rating_key = substr(v_white_key, 3);
    else
      update public.guest_ratings
         set rating = rating - coalesce(v_game.rating_white_delta, 0),
             games_played = greatest(0, games_played - 1)
       where client_id = substr(v_white_key, 3);
    end if;

    if v_black_key like 'u:%' then
      update public.profiles
         set rating = rating - coalesce(v_game.rating_black_delta, 0),
             games_played = greatest(0, games_played - 1)
       where rating_key = substr(v_black_key, 3);
    else
      update public.guest_ratings
         set rating = rating - coalesce(v_game.rating_black_delta, 0),
             games_played = greatest(0, games_played - 1)
       where client_id = substr(v_black_key, 3);
    end if;

    update public.player_category_ratings
       set rating = greatest(1, rating - coalesce(v_game.rating_white_delta, 0)),
           games_played = greatest(0, games_played - 1),
           updated_at = now()
     where player_key = v_white_key and category = v_category;

    update public.player_category_ratings
       set rating = greatest(1, rating - coalesce(v_game.rating_black_delta, 0)),
           games_played = greatest(0, games_played - 1),
           updated_at = now()
     where player_key = v_black_key and category = v_category;

    delete from public.player_category_rating_history
     where room_id = p_room_id
       and category = v_category
       and player_key in (v_white_key, v_black_key);
  end if;

  update public.games
     set rating_voided = true,
         rating_void_reason = coalesce(p_reason, 'reported'),
         rating_voided_at = now()
   where room_id = p_room_id;

  return true;
end;
$function$
;

-- ===== triggers (2) =====
CREATE TRIGGER game_moves_count AFTER INSERT ON public.game_moves FOR EACH ROW EXECUTE FUNCTION games_count_moves();
CREATE TRIGGER games_mark_ended BEFORE INSERT OR UPDATE OF status ON public.games FOR EACH ROW EXECUTE FUNCTION mark_game_ended();

-- ===== rls (45) =====
alter table account_links enable row level security;
alter table admin_credentials enable row level security;
alter table admin_passkeys enable row level security;
alter table anti_cheat_settings enable row level security;
alter table backup_runs enable row level security;
alter table bot_stars enable row level security;
alter table cheat_reports enable row level security;
alter table cheating_warnings enable row level security;
alter table client_events enable row level security;
alter table daily_usage enable row level security;
alter table daily_usage_events enable row level security;
alter table engine_answers enable row level security;
alter table engine_budget enable row level security;
alter table feature_usage enable row level security;
alter table friendships enable row level security;
alter table game_analysis_queue enable row level security;
alter table game_chat enable row level security;
alter table game_first_move enable row level security;
alter table game_invites enable row level security;
alter table game_moves enable row level security;
alter table game_reviews enable row level security;
alter table game_sessions enable row level security;
alter table game_strength_analyses enable row level security;
alter table games enable row level security;
alter table guest_ratings enable row level security;
alter table imported_games enable row level security;
alter table news_article_bodies enable row level security;
alter table news_articles enable row level security;
alter table oauth_accounts enable row level security;
alter table player_category_rating_history enable row level security;
alter table player_category_ratings enable row level security;
alter table player_rating_merge_adjustments enable row level security;
alter table player_strength_profiles enable row level security;
alter table profile_notifications enable row level security;
alter table profile_views enable row level security;
alter table profiles enable row level security;
alter table provider_game_reviews enable row level security;
alter table puzzle_attempts enable row level security;
alter table puzzle_player_stats enable row level security;
alter table puzzle_progress enable row level security;
alter table puzzle_ratings enable row level security;
alter table puzzle_seen enable row level security;
alter table puzzles enable row level security;
alter table sync_import_jobs enable row level security;
alter table sync_link_history enable row level security;

-- ===== policies (0) =====


-- ===== schema_grants (2) =====
grant usage on schema public to postgres, anon, authenticated, service_role;
create schema if not exists graphql_public;

-- ===== table_grants (279) =====
grant DELETE on table public.account_links to service_role;
grant INSERT on table public.account_links to service_role;
grant REFERENCES on table public.account_links to anon, authenticated, service_role;
grant SELECT on table public.account_links to service_role;
grant TRIGGER on table public.account_links to anon, authenticated, service_role;
grant TRUNCATE on table public.account_links to anon, authenticated, service_role;
grant UPDATE on table public.account_links to service_role;
grant DELETE on table public.admin_credentials to service_role;
grant INSERT on table public.admin_credentials to service_role;
grant REFERENCES on table public.admin_credentials to service_role;
grant SELECT on table public.admin_credentials to service_role;
grant TRIGGER on table public.admin_credentials to service_role;
grant TRUNCATE on table public.admin_credentials to service_role;
grant UPDATE on table public.admin_credentials to service_role;
grant DELETE on table public.admin_passkeys to service_role;
grant INSERT on table public.admin_passkeys to service_role;
grant REFERENCES on table public.admin_passkeys to service_role;
grant SELECT on table public.admin_passkeys to service_role;
grant TRIGGER on table public.admin_passkeys to service_role;
grant TRUNCATE on table public.admin_passkeys to service_role;
grant UPDATE on table public.admin_passkeys to service_role;
grant DELETE on table public.anti_cheat_settings to service_role;
grant INSERT on table public.anti_cheat_settings to service_role;
grant REFERENCES on table public.anti_cheat_settings to service_role;
grant SELECT on table public.anti_cheat_settings to service_role;
grant TRIGGER on table public.anti_cheat_settings to service_role;
grant TRUNCATE on table public.anti_cheat_settings to service_role;
grant UPDATE on table public.anti_cheat_settings to service_role;
grant DELETE on table public.backup_runs to service_role;
grant INSERT on table public.backup_runs to service_role;
grant REFERENCES on table public.backup_runs to service_role;
grant SELECT on table public.backup_runs to service_role;
grant TRIGGER on table public.backup_runs to service_role;
grant TRUNCATE on table public.backup_runs to service_role;
grant UPDATE on table public.backup_runs to service_role;
grant DELETE on table public.bot_stars to service_role;
grant INSERT on table public.bot_stars to service_role;
grant REFERENCES on table public.bot_stars to service_role;
grant SELECT on table public.bot_stars to service_role;
grant TRIGGER on table public.bot_stars to service_role;
grant TRUNCATE on table public.bot_stars to service_role;
grant UPDATE on table public.bot_stars to service_role;
grant DELETE on table public.cheat_reports to service_role;
grant INSERT on table public.cheat_reports to service_role;
grant REFERENCES on table public.cheat_reports to service_role;
grant SELECT on table public.cheat_reports to service_role;
grant TRIGGER on table public.cheat_reports to service_role;
grant TRUNCATE on table public.cheat_reports to service_role;
grant UPDATE on table public.cheat_reports to service_role;
grant DELETE on table public.cheating_warnings to service_role;
grant INSERT on table public.cheating_warnings to service_role;
grant REFERENCES on table public.cheating_warnings to service_role;
grant SELECT on table public.cheating_warnings to service_role;
grant TRIGGER on table public.cheating_warnings to service_role;
grant TRUNCATE on table public.cheating_warnings to service_role;
grant UPDATE on table public.cheating_warnings to service_role;
grant DELETE on table public.client_events to service_role;
grant INSERT on table public.client_events to service_role;
grant REFERENCES on table public.client_events to service_role;
grant SELECT on table public.client_events to service_role;
grant TRIGGER on table public.client_events to service_role;
grant TRUNCATE on table public.client_events to service_role;
grant REFERENCES on table public.confirmed_clean_games to anon, authenticated, service_role;
grant TRIGGER on table public.confirmed_clean_games to anon, authenticated, service_role;
grant TRUNCATE on table public.confirmed_clean_games to anon, authenticated, service_role;
grant REFERENCES on table public.daily_usage to anon, authenticated, service_role;
grant TRIGGER on table public.daily_usage to anon, authenticated, service_role;
grant TRUNCATE on table public.daily_usage to anon, authenticated, service_role;
grant REFERENCES on table public.daily_usage_events to anon, authenticated, service_role;
grant TRIGGER on table public.daily_usage_events to anon, authenticated, service_role;
grant TRUNCATE on table public.daily_usage_events to anon, authenticated, service_role;
grant DELETE on table public.engine_answers to service_role;
grant INSERT on table public.engine_answers to service_role;
grant REFERENCES on table public.engine_answers to anon, authenticated, service_role;
grant SELECT on table public.engine_answers to service_role;
grant TRIGGER on table public.engine_answers to anon, authenticated, service_role;
grant TRUNCATE on table public.engine_answers to anon, authenticated, service_role;
grant UPDATE on table public.engine_answers to service_role;
grant DELETE on table public.engine_budget to service_role;
grant INSERT on table public.engine_budget to service_role;
grant REFERENCES on table public.engine_budget to anon, authenticated, service_role;
grant SELECT on table public.engine_budget to service_role;
grant TRIGGER on table public.engine_budget to anon, authenticated, service_role;
grant TRUNCATE on table public.engine_budget to anon, authenticated, service_role;
grant UPDATE on table public.engine_budget to service_role;
grant REFERENCES on table public.feature_usage to service_role;
grant SELECT on table public.feature_usage to service_role;
grant TRIGGER on table public.feature_usage to service_role;
grant TRUNCATE on table public.feature_usage to service_role;
grant DELETE on table public.friendships to service_role;
grant INSERT on table public.friendships to service_role;
grant REFERENCES on table public.friendships to service_role;
grant SELECT on table public.friendships to service_role;
grant TRIGGER on table public.friendships to service_role;
grant TRUNCATE on table public.friendships to service_role;
grant UPDATE on table public.friendships to service_role;
grant DELETE on table public.game_analysis_queue to service_role;
grant INSERT on table public.game_analysis_queue to service_role;
grant REFERENCES on table public.game_analysis_queue to service_role;
grant SELECT on table public.game_analysis_queue to service_role;
grant TRIGGER on table public.game_analysis_queue to service_role;
grant TRUNCATE on table public.game_analysis_queue to service_role;
grant UPDATE on table public.game_analysis_queue to service_role;
grant DELETE on table public.game_chat to service_role;
grant INSERT on table public.game_chat to service_role;
grant REFERENCES on table public.game_chat to service_role;
grant SELECT on table public.game_chat to service_role;
grant TRIGGER on table public.game_chat to service_role;
grant TRUNCATE on table public.game_chat to service_role;
grant UPDATE on table public.game_chat to service_role;
grant REFERENCES on table public.game_first_move to service_role;
grant SELECT on table public.game_first_move to service_role;
grant TRIGGER on table public.game_first_move to service_role;
grant TRUNCATE on table public.game_first_move to service_role;
grant DELETE on table public.game_invites to service_role;
grant INSERT on table public.game_invites to service_role;
grant REFERENCES on table public.game_invites to service_role;
grant SELECT on table public.game_invites to service_role;
grant TRIGGER on table public.game_invites to service_role;
grant TRUNCATE on table public.game_invites to service_role;
grant UPDATE on table public.game_invites to service_role;
grant DELETE on table public.game_moves to service_role;
grant INSERT on table public.game_moves to service_role;
grant REFERENCES on table public.game_moves to service_role;
grant SELECT on table public.game_moves to service_role;
grant TRIGGER on table public.game_moves to service_role;
grant TRUNCATE on table public.game_moves to service_role;
grant UPDATE on table public.game_moves to service_role;
grant DELETE on table public.game_reviews to service_role;
grant INSERT on table public.game_reviews to service_role;
grant REFERENCES on table public.game_reviews to anon, authenticated, service_role;
grant SELECT on table public.game_reviews to service_role;
grant TRIGGER on table public.game_reviews to anon, authenticated, service_role;
grant TRUNCATE on table public.game_reviews to anon, authenticated, service_role;
grant UPDATE on table public.game_reviews to service_role;
grant DELETE on table public.game_sessions to service_role;
grant INSERT on table public.game_sessions to service_role;
grant REFERENCES on table public.game_sessions to service_role;
grant SELECT on table public.game_sessions to service_role;
grant TRIGGER on table public.game_sessions to service_role;
grant TRUNCATE on table public.game_sessions to service_role;
grant UPDATE on table public.game_sessions to service_role;
grant DELETE on table public.game_strength_analyses to service_role;
grant INSERT on table public.game_strength_analyses to service_role;
grant REFERENCES on table public.game_strength_analyses to service_role;
grant SELECT on table public.game_strength_analyses to service_role;
grant TRIGGER on table public.game_strength_analyses to service_role;
grant TRUNCATE on table public.game_strength_analyses to service_role;
grant UPDATE on table public.game_strength_analyses to service_role;
grant DELETE on table public.games to service_role;
grant INSERT on table public.games to service_role;
grant REFERENCES on table public.games to service_role;
grant SELECT on table public.games to service_role;
grant TRIGGER on table public.games to service_role;
grant TRUNCATE on table public.games to service_role;
grant UPDATE on table public.games to service_role;
grant REFERENCES on table public.guest_ratings to service_role;
grant SELECT on table public.guest_ratings to service_role;
grant TRIGGER on table public.guest_ratings to service_role;
grant TRUNCATE on table public.guest_ratings to service_role;
grant DELETE on table public.imported_games to service_role;
grant INSERT on table public.imported_games to service_role;
grant REFERENCES on table public.imported_games to anon, authenticated, service_role;
grant SELECT on table public.imported_games to service_role;
grant TRIGGER on table public.imported_games to anon, authenticated, service_role;
grant TRUNCATE on table public.imported_games to anon, authenticated, service_role;
grant UPDATE on table public.imported_games to service_role;
grant DELETE on table public.news_article_bodies to service_role;
grant INSERT on table public.news_article_bodies to service_role;
grant REFERENCES on table public.news_article_bodies to anon, authenticated, service_role;
grant SELECT on table public.news_article_bodies to service_role;
grant TRIGGER on table public.news_article_bodies to anon, authenticated, service_role;
grant TRUNCATE on table public.news_article_bodies to anon, authenticated, service_role;
grant UPDATE on table public.news_article_bodies to service_role;
grant DELETE on table public.news_articles to service_role;
grant INSERT on table public.news_articles to service_role;
grant REFERENCES on table public.news_articles to anon, authenticated, service_role;
grant SELECT on table public.news_articles to service_role;
grant TRIGGER on table public.news_articles to anon, authenticated, service_role;
grant TRUNCATE on table public.news_articles to anon, authenticated, service_role;
grant UPDATE on table public.news_articles to service_role;
grant DELETE on table public.oauth_accounts to service_role;
grant INSERT on table public.oauth_accounts to service_role;
grant REFERENCES on table public.oauth_accounts to service_role;
grant SELECT on table public.oauth_accounts to service_role;
grant TRIGGER on table public.oauth_accounts to service_role;
grant TRUNCATE on table public.oauth_accounts to service_role;
grant UPDATE on table public.oauth_accounts to service_role;
grant DELETE on table public.player_category_rating_history to service_role;
grant INSERT on table public.player_category_rating_history to service_role;
grant REFERENCES on table public.player_category_rating_history to service_role;
grant SELECT on table public.player_category_rating_history to service_role;
grant TRIGGER on table public.player_category_rating_history to service_role;
grant TRUNCATE on table public.player_category_rating_history to service_role;
grant UPDATE on table public.player_category_rating_history to service_role;
grant DELETE on table public.player_category_ratings to service_role;
grant INSERT on table public.player_category_ratings to service_role;
grant REFERENCES on table public.player_category_ratings to service_role;
grant SELECT on table public.player_category_ratings to service_role;
grant TRIGGER on table public.player_category_ratings to service_role;
grant TRUNCATE on table public.player_category_ratings to service_role;
grant UPDATE on table public.player_category_ratings to service_role;
grant DELETE on table public.player_rating_merge_adjustments to service_role;
grant INSERT on table public.player_rating_merge_adjustments to service_role;
grant REFERENCES on table public.player_rating_merge_adjustments to service_role;
grant SELECT on table public.player_rating_merge_adjustments to service_role;
grant TRIGGER on table public.player_rating_merge_adjustments to service_role;
grant TRUNCATE on table public.player_rating_merge_adjustments to service_role;
grant UPDATE on table public.player_rating_merge_adjustments to service_role;
grant DELETE on table public.player_strength_profiles to service_role;
grant INSERT on table public.player_strength_profiles to service_role;
grant REFERENCES on table public.player_strength_profiles to service_role;
grant SELECT on table public.player_strength_profiles to service_role;
grant TRIGGER on table public.player_strength_profiles to service_role;
grant TRUNCATE on table public.player_strength_profiles to service_role;
grant UPDATE on table public.player_strength_profiles to service_role;
grant DELETE on table public.profile_notifications to service_role;
grant INSERT on table public.profile_notifications to service_role;
grant REFERENCES on table public.profile_notifications to service_role;
grant SELECT on table public.profile_notifications to service_role;
grant TRIGGER on table public.profile_notifications to service_role;
grant TRUNCATE on table public.profile_notifications to service_role;
grant UPDATE on table public.profile_notifications to service_role;
grant REFERENCES on table public.profile_views to service_role;
grant SELECT on table public.profile_views to service_role;
grant TRIGGER on table public.profile_views to service_role;
grant TRUNCATE on table public.profile_views to service_role;
grant DELETE on table public.profiles to service_role;
grant INSERT on table public.profiles to service_role;
grant REFERENCES on table public.profiles to service_role;
grant SELECT on table public.profiles to service_role;
grant TRIGGER on table public.profiles to service_role;
grant TRUNCATE on table public.profiles to service_role;
grant UPDATE on table public.profiles to service_role;
grant DELETE on table public.provider_game_reviews to service_role;
grant INSERT on table public.provider_game_reviews to service_role;
grant REFERENCES on table public.provider_game_reviews to anon, authenticated, service_role;
grant SELECT on table public.provider_game_reviews to service_role;
grant TRIGGER on table public.provider_game_reviews to anon, authenticated, service_role;
grant TRUNCATE on table public.provider_game_reviews to anon, authenticated, service_role;
grant UPDATE on table public.provider_game_reviews to service_role;
grant REFERENCES on table public.puzzle_attempts to service_role;
grant SELECT on table public.puzzle_attempts to service_role;
grant TRIGGER on table public.puzzle_attempts to service_role;
grant TRUNCATE on table public.puzzle_attempts to service_role;
grant REFERENCES on table public.puzzle_player_stats to service_role;
grant SELECT on table public.puzzle_player_stats to service_role;
grant TRIGGER on table public.puzzle_player_stats to service_role;
grant TRUNCATE on table public.puzzle_player_stats to service_role;
grant REFERENCES on table public.puzzle_progress to service_role;
grant SELECT on table public.puzzle_progress to service_role;
grant TRIGGER on table public.puzzle_progress to service_role;
grant TRUNCATE on table public.puzzle_progress to service_role;
grant REFERENCES on table public.puzzle_ratings to service_role;
grant SELECT on table public.puzzle_ratings to service_role;
grant TRIGGER on table public.puzzle_ratings to service_role;
grant TRUNCATE on table public.puzzle_ratings to service_role;
grant REFERENCES on table public.puzzle_seen to service_role;
grant SELECT on table public.puzzle_seen to service_role;
grant TRIGGER on table public.puzzle_seen to service_role;
grant TRUNCATE on table public.puzzle_seen to service_role;
grant REFERENCES on table public.puzzles to service_role;
grant SELECT on table public.puzzles to service_role;
grant TRIGGER on table public.puzzles to service_role;
grant TRUNCATE on table public.puzzles to service_role;
grant DELETE on table public.sync_import_jobs to service_role;
grant INSERT on table public.sync_import_jobs to service_role;
grant REFERENCES on table public.sync_import_jobs to service_role;
grant SELECT on table public.sync_import_jobs to service_role;
grant TRIGGER on table public.sync_import_jobs to service_role;
grant TRUNCATE on table public.sync_import_jobs to service_role;
grant UPDATE on table public.sync_import_jobs to service_role;
grant DELETE on table public.sync_link_history to service_role;
grant INSERT on table public.sync_link_history to service_role;
grant REFERENCES on table public.sync_link_history to service_role;
grant SELECT on table public.sync_link_history to service_role;
grant TRIGGER on table public.sync_link_history to service_role;
grant TRUNCATE on table public.sync_link_history to service_role;
grant UPDATE on table public.sync_link_history to service_role;

-- ===== routine_grants (72) =====
revoke all on function public.abort_expired_first_moves() from public;
grant execute on function public.abort_expired_first_moves() to service_role;
grant execute on function public.abort_expired_first_moves() to anon;
grant execute on function public.abort_expired_first_moves() to authenticated;
revoke all on function public.abort_first_move_by_player(p_room_id text, p_player_id text) from public;
grant execute on function public.abort_first_move_by_player(p_room_id text, p_player_id text) to service_role;
grant execute on function public.abort_first_move_by_player(p_room_id text, p_player_id text) to anon;
grant execute on function public.abort_first_move_by_player(p_room_id text, p_player_id text) to authenticated;
revoke all on function public.accept_rematch(p_old_room_id text, p_new_room_id text, p_white_player_id text, p_white_player_name text, p_black_player_id text, p_black_player_name text, p_time_control_ms integer, p_increment_ms integer, p_start_fen text) from public;
grant execute on function public.accept_rematch(p_old_room_id text, p_new_room_id text, p_white_player_id text, p_white_player_name text, p_black_player_id text, p_black_player_name text, p_time_control_ms integer, p_increment_ms integer, p_start_fen text) to service_role;
revoke all on function public.add_game_chat(p_room_id text, p_id text, p_sender_color text, p_sender_name text, p_type text, p_value text) from public;
grant execute on function public.add_game_chat(p_room_id text, p_id text, p_sender_color text, p_sender_name text, p_type text, p_value text) to service_role;
revoke all on function public.apply_game_move(p_room_id text, p_from text, p_to text, p_san text, p_piece text, p_fen text, p_pgn text, p_turn text, p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer, p_expected_version integer, p_winner text, p_draw_reason text, p_last_move jsonb, p_active_since timestamp with time zone, p_status text, p_clear_draw_offer boolean, p_moved_color text, p_lag_refund_ms integer, p_lag_claim_ms integer) from public;
grant execute on function public.apply_game_move(p_room_id text, p_from text, p_to text, p_san text, p_piece text, p_fen text, p_pgn text, p_turn text, p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer, p_expected_version integer, p_winner text, p_draw_reason text, p_last_move jsonb, p_active_since timestamp with time zone, p_status text, p_clear_draw_offer boolean, p_moved_color text, p_lag_refund_ms integer, p_lag_claim_ms integer) to service_role;
revoke all on function public.apply_puzzle_result(p_player_key text, p_puzzle_id text, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_solved boolean, p_hint_used boolean) from public;
grant execute on function public.apply_puzzle_result(p_player_key text, p_puzzle_id text, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_solved boolean, p_hint_used boolean) to service_role;
grant execute on function public.apply_puzzle_result(p_player_key text, p_puzzle_id text, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_solved boolean, p_hint_used boolean) to anon;
grant execute on function public.apply_puzzle_result(p_player_key text, p_puzzle_id text, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_solved boolean, p_hint_used boolean) to authenticated;
revoke all on function public.apply_rated_result(p_room_id text, p_result text) from public;
grant execute on function public.apply_rated_result(p_room_id text, p_result text) to service_role;
revoke all on function public.apply_rating_merge(p_player_key text, p_global_rating integer, p_global_games integer, p_categories jsonb, p_adjustments jsonb, p_imported_history jsonb) from public;
grant execute on function public.apply_rating_merge(p_player_key text, p_global_rating integer, p_global_games integer, p_categories jsonb, p_adjustments jsonb, p_imported_history jsonb) to service_role;
revoke all on function public.award_bot_star(p_client_id text, p_bot_tier_id text, p_stars smallint, p_accuracy numeric, p_room_id text) from public;
grant execute on function public.award_bot_star(p_client_id text, p_bot_tier_id text, p_stars smallint, p_accuracy numeric, p_room_id text) to service_role;
revoke all on function public.charge_engine_seconds(p_seconds numeric) from public;
grant execute on function public.charge_engine_seconds(p_seconds numeric) to service_role;
grant execute on function public.charge_engine_seconds(p_seconds numeric) to anon;
grant execute on function public.charge_engine_seconds(p_seconds numeric) to authenticated;
revoke all on function public.claim_waiting_room(p_player_id text, p_player_name text, p_time_control_ms integer, p_increment_ms integer, p_match_any_time_control boolean, p_exclude_room_id text, p_client_id text, p_player_rating integer) from public;
grant execute on function public.claim_waiting_room(p_player_id text, p_player_name text, p_time_control_ms integer, p_increment_ms integer, p_match_any_time_control boolean, p_exclude_room_id text, p_client_id text, p_player_rating integer) to service_role;
grant execute on function public.claim_waiting_room(p_player_id text, p_player_name text, p_time_control_ms integer, p_increment_ms integer, p_match_any_time_control boolean, p_exclude_room_id text, p_client_id text, p_player_rating integer) to anon;
grant execute on function public.claim_waiting_room(p_player_id text, p_player_name text, p_time_control_ms integer, p_increment_ms integer, p_match_any_time_control boolean, p_exclude_room_id text, p_client_id text, p_player_rating integer) to authenticated;
revoke all on function public.close_idle_bot_games(p_idle_after interval, p_batch_limit integer) from public;
grant execute on function public.close_idle_bot_games(p_idle_after interval, p_batch_limit integer) to service_role;
revoke all on function public.close_previous_bot_games(p_client_id text, p_except_room_id text) from public;
grant execute on function public.close_previous_bot_games(p_client_id text, p_except_room_id text) to service_role;
revoke all on function public.close_stale_games(p_abandoned_after interval, p_batch_limit integer) from public;
grant execute on function public.close_stale_games(p_abandoned_after interval, p_batch_limit integer) to service_role;
revoke all on function public.consume_daily_usage(p_identity text, p_feature text, p_limit integer, p_event_id text) from public;
grant execute on function public.consume_daily_usage(p_identity text, p_feature text, p_limit integer, p_event_id text) to service_role;
revoke all on function public.create_game(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_matchmaking_expires_at timestamp with time zone, p_opponent_is_bot boolean, p_bot_rating integer, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_lobby_open boolean, p_correspondence boolean) from public;
grant execute on function public.create_game(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_matchmaking_expires_at timestamp with time zone, p_opponent_is_bot boolean, p_bot_rating integer, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_lobby_open boolean, p_correspondence boolean) to service_role;
grant execute on function public.create_game(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_matchmaking_expires_at timestamp with time zone, p_opponent_is_bot boolean, p_bot_rating integer, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_lobby_open boolean, p_correspondence boolean) to anon;
grant execute on function public.create_game(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_matchmaking_expires_at timestamp with time zone, p_opponent_is_bot boolean, p_bot_rating integer, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_lobby_open boolean, p_correspondence boolean) to authenticated;
revoke all on function public.create_game_session(p_token text, p_room_id text, p_player_id text, p_player_name text, p_color text, p_client_id text) from public;
grant execute on function public.create_game_session(p_token text, p_room_id text, p_player_id text, p_player_name text, p_color text, p_client_id text) to service_role;
revoke all on function public.create_game_with_start_fen(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_opponent_is_bot boolean, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_start_fen text) from public;
grant execute on function public.create_game_with_start_fen(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_opponent_is_bot boolean, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_start_fen text) to service_role;
grant execute on function public.create_game_with_start_fen(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_opponent_is_bot boolean, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_start_fen text) to anon;
grant execute on function public.create_game_with_start_fen(p_room_id text, p_fen text, p_time_control_ms integer, p_increment_ms integer, p_status text, p_matchmaking_open boolean, p_opponent_is_bot boolean, p_white_player jsonb, p_black_player jsonb, p_white_player_id text, p_black_player_id text, p_start_fen text) to authenticated;
revoke all on function public.db_clock_ms() from public;
grant execute on function public.db_clock_ms() to service_role;
revoke all on function public.expire_first_move_timer(p_room_id text) from public;
grant execute on function public.expire_first_move_timer(p_room_id text) to service_role;
grant execute on function public.expire_first_move_timer(p_room_id text) to anon;
grant execute on function public.expire_first_move_timer(p_room_id text) to authenticated;
revoke all on function public.finish_game(p_room_id text, p_winner text, p_draw_reason text, p_status text) from public;
grant execute on function public.finish_game(p_room_id text, p_winner text, p_draw_reason text, p_status text) to service_role;
revoke all on function public.first_move_seconds(p_time_control_ms integer) from public;
grant execute on function public.first_move_seconds(p_time_control_ms integer) to service_role;
grant execute on function public.first_move_seconds(p_time_control_ms integer) to anon;
grant execute on function public.first_move_seconds(p_time_control_ms integer) to authenticated;
revoke all on function public.first_move_state(p_room_id text) from public;
grant execute on function public.first_move_state(p_room_id text) to service_role;
grant execute on function public.first_move_state(p_room_id text) to anon;
grant execute on function public.first_move_state(p_room_id text) to authenticated;
revoke all on function public.games_count_moves() from public;
grant execute on function public.games_count_moves() to service_role;
grant execute on function public.games_count_moves() to anon;
grant execute on function public.games_count_moves() to authenticated;
revoke all on function public.get_category_rating_history(p_player_key text, p_days integer) from public;
grant execute on function public.get_category_rating_history(p_player_key text, p_days integer) to service_role;
grant execute on function public.get_category_rating_history(p_player_key text, p_days integer) to anon;
grant execute on function public.get_category_rating_history(p_player_key text, p_days integer) to authenticated;
revoke all on function public.get_category_ratings(p_player_key text) from public;
grant execute on function public.get_category_ratings(p_player_key text) to service_role;
grant execute on function public.get_category_ratings(p_player_key text) to anon;
grant execute on function public.get_category_ratings(p_player_key text) to authenticated;
revoke all on function public.get_profile_views(p_player_key text) from public;
grant execute on function public.get_profile_views(p_player_key text) to service_role;
grant execute on function public.get_profile_views(p_player_key text) to anon;
grant execute on function public.get_profile_views(p_player_key text) to authenticated;
revoke all on function public.get_puzzle_rating(p_player_key text) from public;
grant execute on function public.get_puzzle_rating(p_player_key text) to service_role;
grant execute on function public.get_puzzle_rating(p_player_key text) to anon;
grant execute on function public.get_puzzle_rating(p_player_key text) to authenticated;
revoke all on function public.get_puzzle_stats(p_profile_id uuid) from public;
grant execute on function public.get_puzzle_stats(p_profile_id uuid) to service_role;
grant execute on function public.get_puzzle_stats(p_profile_id uuid) to anon;
grant execute on function public.get_puzzle_stats(p_profile_id uuid) to authenticated;
revoke all on function public.get_rating(p_player_key text) from public;
grant execute on function public.get_rating(p_player_key text) to service_role;
grant execute on function public.get_rating(p_player_key text) to anon;
grant execute on function public.get_rating(p_player_key text) to authenticated;
revoke all on function public.increment_feature_usage(p_feature text) from public;
grant execute on function public.increment_feature_usage(p_feature text) to service_role;
grant execute on function public.increment_feature_usage(p_feature text) to anon;
grant execute on function public.increment_feature_usage(p_feature text) to authenticated;
revoke all on function public.increment_reports_received(p_player_key text) from public;
grant execute on function public.increment_reports_received(p_player_key text) to service_role;
grant execute on function public.increment_reports_received(p_player_key text) to anon;
grant execute on function public.increment_reports_received(p_player_key text) to authenticated;
revoke all on function public.is_persian(text) from public;
grant execute on function public.is_persian(text) to service_role;
grant execute on function public.is_persian(text) to anon;
grant execute on function public.is_persian(text) to authenticated;
revoke all on function public.issue_warning(p_player_key text) from public;
grant execute on function public.issue_warning(p_player_key text) to service_role;
grant execute on function public.issue_warning(p_player_key text) to anon;
grant execute on function public.issue_warning(p_player_key text) to authenticated;
revoke all on function public.join_game(p_room_id text, p_player jsonb, p_player_id text, p_expected_version integer) from public;
grant execute on function public.join_game(p_room_id text, p_player jsonb, p_player_id text, p_expected_version integer) to service_role;
revoke all on function public.list_lobby_games(p_limit integer, p_client_id text, p_correspondence boolean) from public;
grant execute on function public.list_lobby_games(p_limit integer, p_client_id text, p_correspondence boolean) to service_role;
grant execute on function public.list_lobby_games(p_limit integer, p_client_id text, p_correspondence boolean) to anon;
grant execute on function public.list_lobby_games(p_limit integer, p_client_id text, p_correspondence boolean) to authenticated;
revoke all on function public.list_open_bot_games(p_client_id text, p_limit integer) from public;
grant execute on function public.list_open_bot_games(p_client_id text, p_limit integer) to service_role;
revoke all on function public.mark_game_ended() from public;
grant execute on function public.mark_game_ended() to service_role;
grant execute on function public.mark_game_ended() to anon;
grant execute on function public.mark_game_ended() to authenticated;
revoke all on function public.pick_lichess_puzzle(p_difficulty integer, p_themes text[], p_exclude_ids text[], p_profile_id uuid, p_limit integer) from public;
grant execute on function public.pick_lichess_puzzle(p_difficulty integer, p_themes text[], p_exclude_ids text[], p_profile_id uuid, p_limit integer) to service_role;
grant execute on function public.pick_lichess_puzzle(p_difficulty integer, p_themes text[], p_exclude_ids text[], p_profile_id uuid, p_limit integer) to anon;
grant execute on function public.pick_lichess_puzzle(p_difficulty integer, p_themes text[], p_exclude_ids text[], p_profile_id uuid, p_limit integer) to authenticated;
revoke all on function public.popular_time_controls() from public;
grant execute on function public.popular_time_controls() to service_role;
grant execute on function public.popular_time_controls() to anon;
grant execute on function public.popular_time_controls() to authenticated;
revoke all on function public.profile_id_from_lookup(p_lookup jsonb, p_key text) from public;
grant execute on function public.profile_id_from_lookup(p_lookup jsonb, p_key text) to service_role;
revoke all on function public.prune_abandoned_rooms(p_interval interval) from public;
grant execute on function public.prune_abandoned_rooms(p_interval interval) to service_role;
revoke all on function public.prune_client_events(p_retain_days integer) from public;
grant execute on function public.prune_client_events(p_retain_days integer) to service_role;
revoke all on function public.prune_client_events_batch(p_retain_days integer, p_batch_size integer) from public;
grant execute on function public.prune_client_events_batch(p_retain_days integer, p_batch_size integer) to service_role;
revoke all on function public.prune_daily_usage() from public;
grant execute on function public.prune_daily_usage() to service_role;
revoke all on function public.prune_engine_budget() from public;
grant execute on function public.prune_engine_budget() to service_role;
grant execute on function public.prune_engine_budget() to anon;
grant execute on function public.prune_engine_budget() to authenticated;
revoke all on function public.prune_stale_games(p_interval interval) from public;
grant execute on function public.prune_stale_games(p_interval interval) to service_role;
revoke all on function public.puzzle_glicko_f(p_x double precision, p_delta double precision, p_phi double precision, p_a double precision, p_v double precision) from public;
grant execute on function public.puzzle_glicko_f(p_x double precision, p_delta double precision, p_phi double precision, p_a double precision, p_v double precision) to service_role;
grant execute on function public.puzzle_glicko_f(p_x double precision, p_delta double precision, p_phi double precision, p_a double precision, p_v double precision) to anon;
grant execute on function public.puzzle_glicko_f(p_x double precision, p_delta double precision, p_phi double precision, p_a double precision, p_v double precision) to authenticated;
revoke all on function public.puzzle_glicko_update(p_rating double precision, p_deviation double precision, p_volatility double precision, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_score double precision, p_idle_periods double precision) from public;
grant execute on function public.puzzle_glicko_update(p_rating double precision, p_deviation double precision, p_volatility double precision, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_score double precision, p_idle_periods double precision) to service_role;
grant execute on function public.puzzle_glicko_update(p_rating double precision, p_deviation double precision, p_volatility double precision, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_score double precision, p_idle_periods double precision) to anon;
grant execute on function public.puzzle_glicko_update(p_rating double precision, p_deviation double precision, p_volatility double precision, p_puzzle_rating double precision, p_puzzle_deviation double precision, p_score double precision, p_idle_periods double precision) to authenticated;
revoke all on function public.puzzle_player_key(p_player_key text) from public;
grant execute on function public.puzzle_player_key(p_player_key text) to service_role;
grant execute on function public.puzzle_player_key(p_player_key text) to anon;
grant execute on function public.puzzle_player_key(p_player_key text) to authenticated;
revoke all on function public.puzzle_seen_ids(p_player_key text) from public;
grant execute on function public.puzzle_seen_ids(p_player_key text) to service_role;
grant execute on function public.puzzle_seen_ids(p_player_key text) to anon;
grant execute on function public.puzzle_seen_ids(p_player_key text) to authenticated;
revoke all on function public.read_engine_seconds() from public;
grant execute on function public.read_engine_seconds() to service_role;
grant execute on function public.read_engine_seconds() to anon;
grant execute on function public.read_engine_seconds() to authenticated;
revoke all on function public.read_game_clock(p_room_id text) from public;
grant execute on function public.read_game_clock(p_room_id text) to service_role;
revoke all on function public.record_profile_view(p_profile_key text, p_viewer_key text) from public;
grant execute on function public.record_profile_view(p_profile_key text, p_viewer_key text) to service_role;
revoke all on function public.record_puzzle_attempt(p_profile_id uuid, p_puzzle_id text, p_solved boolean, p_elapsed_ms integer, p_hint_used boolean) from public;
grant execute on function public.record_puzzle_attempt(p_profile_id uuid, p_puzzle_id text, p_solved boolean, p_elapsed_ms integer, p_hint_used boolean) to service_role;
grant execute on function public.record_puzzle_attempt(p_profile_id uuid, p_puzzle_id text, p_solved boolean, p_elapsed_ms integer, p_hint_used boolean) to anon;
grant execute on function public.record_puzzle_attempt(p_profile_id uuid, p_puzzle_id text, p_solved boolean, p_elapsed_ms integer, p_hint_used boolean) to authenticated;
revoke all on function public.reopen_bot_game(p_room_id text, p_client_id text) from public;
grant execute on function public.reopen_bot_game(p_room_id text, p_client_id text) to service_role;
revoke all on function public.replace_profile_graph(p_users jsonb) from public;
grant execute on function public.replace_profile_graph(p_users jsonb) to service_role;
revoke all on function public.resolve_game_session(p_room_id text, p_token text) from public;
grant execute on function public.resolve_game_session(p_room_id text, p_token text) to service_role;
revoke all on function public.rls_auto_enable() from public;
grant execute on function public.rls_auto_enable() to service_role;
revoke all on function public.save_news_rewrite(p_key text, p_title text, p_summary text, p_blocks jsonb, p_hero_image text, p_byline text, p_published_at timestamp with time zone, p_source text) from public;
grant execute on function public.save_news_rewrite(p_key text, p_title text, p_summary text, p_blocks jsonb, p_hero_image text, p_byline text, p_published_at timestamp with time zone, p_source text) to service_role;
revoke all on function public.seat_rating(p_room_id text, p_color text) from public;
grant execute on function public.seat_rating(p_room_id text, p_color text) to service_role;
grant execute on function public.seat_rating(p_room_id text, p_color text) to anon;
grant execute on function public.seat_rating(p_room_id text, p_color text) to authenticated;
revoke all on function public.set_game_offer(p_room_id text, p_kind text, p_offer jsonb, p_expected_version integer) from public;
grant execute on function public.set_game_offer(p_room_id text, p_kind text, p_offer jsonb, p_expected_version integer) to service_role;
revoke all on function public.set_game_start_fen(p_room_id text, p_start_fen text) from public;
grant execute on function public.set_game_start_fen(p_room_id text, p_start_fen text) to service_role;
grant execute on function public.set_game_start_fen(p_room_id text, p_start_fen text) to anon;
grant execute on function public.set_game_start_fen(p_room_id text, p_start_fen text) to authenticated;
revoke all on function public.set_guest_starting_rating(p_client_id text, p_rating integer) from public;
grant execute on function public.set_guest_starting_rating(p_client_id text, p_rating integer) to service_role;
grant execute on function public.set_guest_starting_rating(p_client_id text, p_rating integer) to anon;
grant execute on function public.set_guest_starting_rating(p_client_id text, p_rating integer) to authenticated;
revoke all on function public.set_news_publication(rows jsonb, published boolean) from public;
grant execute on function public.set_news_publication(rows jsonb, published boolean) to service_role;
revoke all on function public.start_first_move_timer(p_room_id text) from public;
grant execute on function public.start_first_move_timer(p_room_id text) to service_role;
grant execute on function public.start_first_move_timer(p_room_id text) to anon;
grant execute on function public.start_first_move_timer(p_room_id text) to authenticated;
revoke all on function public.submit_cheat_report(p_room_id text, p_reporter_key text, p_reported_key text, p_reason text) from public;
grant execute on function public.submit_cheat_report(p_room_id text, p_reporter_key text, p_reported_key text, p_reason text) to service_role;
grant execute on function public.submit_cheat_report(p_room_id text, p_reporter_key text, p_reported_key text, p_reason text) to anon;
grant execute on function public.submit_cheat_report(p_room_id text, p_reporter_key text, p_reported_key text, p_reason text) to authenticated;
revoke all on function public.token_hash(p_token text) from public;
grant execute on function public.token_hash(p_token text) to service_role;
revoke all on function public.unaccepted_quick_matches() from public;
grant execute on function public.unaccepted_quick_matches() to service_role;
grant execute on function public.unaccepted_quick_matches() to anon;
grant execute on function public.unaccepted_quick_matches() to authenticated;
revoke all on function public.undo_news_rewrite(p_key text) from public;
grant execute on function public.undo_news_rewrite(p_key text) to service_role;
revoke all on function public.update_news_translations(rows jsonb) from public;
grant execute on function public.update_news_translations(rows jsonb) to service_role;
revoke all on function public.void_game_rating(p_room_id text, p_reason text) from public;
grant execute on function public.void_game_rating(p_room_id text, p_reason text) to service_role;
