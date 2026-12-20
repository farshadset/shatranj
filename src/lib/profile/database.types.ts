export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: '14.18'
  }
  public: {
    Tables: {
      cheating_warnings: {
        Row: {
          acknowledged: boolean
          created_at: string
          id: string
          player_key: string
          room_id: string
        }
        Insert: {
          acknowledged?: boolean
          created_at?: string
          id: string
          player_key: string
          room_id: string
        }
        Update: {
          acknowledged?: boolean
          created_at?: string
          id?: string
          player_key?: string
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'cheating_warnings_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      client_events: {
        Row: {
          client_id: string | null
          created_at: string
          detail: Json
          fingerprint: string
          id: number
          kind: string
          message: string | null
          name: string
          room_id: string | null
          route: string | null
          source: string
          stack: string | null
        }
        Insert: {
          client_id?: string | null
          created_at?: string
          detail?: Json
          fingerprint: string
          id?: number
          kind: string
          message?: string | null
          name: string
          room_id?: string | null
          route?: string | null
          source?: string
          stack?: string | null
        }
        Update: {
          client_id?: string | null
          created_at?: string
          detail?: Json
          fingerprint?: string
          id?: number
          kind?: string
          message?: string | null
          name?: string
          room_id?: string | null
          route?: string | null
          source?: string
          stack?: string | null
        }
        Relationships: []
      }
      classroom_bans: {
        Row: {
          client_id: string | null
          created_at: string
          id: number
          name: string
          room_id: string
          token_hash: string
          until: string | null
          username: string | null
        }
        Insert: {
          client_id?: string | null
          created_at?: string
          id?: number
          name: string
          room_id: string
          token_hash: string
          until?: string | null
          username?: string | null
        }
        Update: {
          client_id?: string | null
          created_at?: string
          id?: number
          name?: string
          room_id?: string
          token_hash?: string
          until?: string | null
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'classroom_bans_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'classroom_rooms'
            referencedColumns: ['room_id']
          },
        ]
      }
      classroom_events: {
        Row: {
          created_at: string
          id: number
          kind: string
          payload: Json
          room_id: string
          sender_id: string | null
          sender_name: string | null
          target_id: string | null
        }
        Insert: {
          created_at?: string
          id?: number
          kind: string
          payload?: Json
          room_id: string
          sender_id?: string | null
          sender_name?: string | null
          target_id?: string | null
        }
        Update: {
          created_at?: string
          id?: number
          kind?: string
          payload?: Json
          room_id?: string
          sender_id?: string | null
          sender_name?: string | null
          target_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'classroom_events_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'classroom_rooms'
            referencedColumns: ['room_id']
          },
        ]
      }
      classroom_participants: {
        Row: {
          camera_muted: boolean
          chat_muted: boolean
          client_id: string | null
          control: string
          id: string
          joined_at: string
          last_seen_at: string
          mic_muted: boolean
          muted: boolean
          name: string
          role: string
          room_id: string
          token_hash: string
          username: string | null
        }
        Insert: {
          camera_muted?: boolean
          chat_muted?: boolean
          client_id?: string | null
          control?: string
          id?: string
          joined_at?: string
          last_seen_at?: string
          mic_muted?: boolean
          muted?: boolean
          name: string
          role?: string
          room_id: string
          token_hash: string
          username?: string | null
        }
        Update: {
          camera_muted?: boolean
          chat_muted?: boolean
          client_id?: string | null
          control?: string
          id?: string
          joined_at?: string
          last_seen_at?: string
          mic_muted?: boolean
          muted?: boolean
          name?: string
          role?: string
          room_id?: string
          token_hash?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'classroom_participants_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'classroom_rooms'
            referencedColumns: ['room_id']
          },
        ]
      }
      classroom_rooms: {
        Row: {
          created_at: string
          host_name: string
          host_plan: string
          host_username: string | null
          mode: string
          network_key: string | null
          open_enrollment: boolean
          participant_limit: number
          room_id: string
          state: Json
          title: string
          updated_at: string
          version: number
        }
        Insert: {
          created_at?: string
          host_name: string
          host_plan?: string
          host_username?: string | null
          mode?: string
          network_key?: string | null
          open_enrollment?: boolean
          participant_limit?: number
          room_id: string
          state?: Json
          title?: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          host_name?: string
          host_plan?: string
          host_username?: string | null
          mode?: string
          network_key?: string | null
          open_enrollment?: boolean
          participant_limit?: number
          room_id?: string
          state?: Json
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      friendships: {
        Row: {
          addressee_id: string
          created_at: string
          requester_id: string
          responded_at: string | null
          status: string
        }
        Insert: {
          addressee_id: string
          created_at?: string
          requester_id: string
          responded_at?: string | null
          status?: string
        }
        Update: {
          addressee_id?: string
          created_at?: string
          requester_id?: string
          responded_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: 'friendships_addressee_id_fkey'
            columns: ['addressee_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'friendships_requester_id_fkey'
            columns: ['requester_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      game_invites: {
        Row: {
          created_at: string
          from_id: string
          id: string
          increment_seconds: number
          room_id: string
          start_fen?: string
          status: string
          time_control_minutes: number
          to_id: string
        }
        Insert: {
          created_at?: string
          from_id: string
          id: string
          increment_seconds: number
          room_id: string
          status?: string
          time_control_minutes: number
          to_id: string
        }
        Update: {
          created_at?: string
          from_id?: string
          id?: string
          increment_seconds?: number
          room_id?: string
          status?: string
          time_control_minutes?: number
          to_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'game_invites_from_id_fkey'
            columns: ['from_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'game_invites_to_id_fkey'
            columns: ['to_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      profile_notifications: {
        Row: {
          actor_username: string
          created_at: string
          id: string
          read: boolean
          type: string
          user_id: string
        }
        Insert: {
          actor_username: string
          created_at?: string
          id: string
          read?: boolean
          type: string
          user_id: string
        }
        Update: {
          actor_username?: string
          created_at?: string
          id?: string
          read?: boolean
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'profile_notifications_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      profiles: {
        Row: {
          auth_user_id: string | null
          created_at: string
          id: string
          last_active_at: string | null
          game_history_visibility: string | null
          games_played: number
          normalized_username: string
          password_hash: string | null
          plan: string
          presence_visibility: string | null
          rating: number
          rating_key: string | null
          username: string
        }
        Insert: {
          auth_user_id?: string | null
          created_at?: string
          game_history_visibility?: string | null
          id?: string
          last_active_at?: string | null
          normalized_username: string
          password_hash?: string | null
          plan?: string
          presence_visibility?: string | null
          rating?: number
          rating_key?: string | null
          username: string
        }
        Update: {
          auth_user_id?: string | null
          created_at?: string
          game_history_visibility?: string | null
          games_played?: number
          id?: string
          last_active_at?: string | null
          normalized_username?: string
          password_hash?: string | null
          plan?: string
          presence_visibility?: string | null
          rating?: number
          rating_key?: string | null
          username?: string
        }
        Relationships: []
      }
      oauth_accounts: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          email: string | null
          email_verified: boolean
          id: string
          last_login_at: string | null
          normalized_username: string
          profile_id: string
          provider: string
          subject: string
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          email_verified?: boolean
          id?: string
          last_login_at?: string | null
          normalized_username: string
          profile_id: string
          provider: string
          subject: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          email_verified?: boolean
          id?: string
          last_login_at?: string | null
          normalized_username?: string
          profile_id?: string
          provider?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'oauth_accounts_profile_id_fkey'
            columns: ['profile_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      game_sessions: {
        Row: {
          client_id: string
          color: string | null
          created_at: string
          last_seen_at: string
          player_id: string
          player_name: string
          room_id: string
          token_hash: string
        }
        Insert: {
          client_id?: string
          color?: string | null
          created_at?: string
          last_seen_at?: string
          player_id: string
          player_name: string
          room_id: string
          token_hash: string
        }
        Update: {
          client_id?: string
          color?: string | null
          created_at?: string
          last_seen_at?: string
          player_id?: string
          player_name?: string
          room_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: 'game_sessions_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      game_chat: {
        Row: {
          created_at: string
          id: string
          room_id: string
          sender_color: string
          sender_name: string
          type: string
          value: string
        }
        Insert: {
          created_at?: string
          id: string
          room_id: string
          sender_color: string
          sender_name?: string
          type?: string
          value: string
        }
        Update: {
          created_at?: string
          id?: string
          room_id?: string
          sender_color?: string
          sender_name?: string
          type?: string
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: 'game_chat_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      game_moves: {
        Row: {
          black_time_ms: number
          created_at: string
          from_square: string
          id: number
          lag_claim_ms: number
          lag_refund_ms: number
          piece: string | null
          ply: number
          room_id: string
          san: string
          to_square: string
          white_time_ms: number
        }
        Insert: {
          black_time_ms?: number
          created_at?: string
          from_square: string
          id?: never
          lag_claim_ms?: number
          lag_refund_ms?: number
          piece?: string | null
          ply: number
          room_id: string
          san: string
          to_square: string
          white_time_ms?: number
        }
        Update: {
          black_time_ms?: number
          created_at?: string
          from_square?: string
          id?: never
          lag_claim_ms?: number
          lag_refund_ms?: number
          piece?: string | null
          ply?: number
          room_id?: string
          san?: string
          to_square?: string
          white_time_ms?: number
        }
        Relationships: [
          {
            foreignKeyName: 'game_moves_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      games: {
        Row: {
          active_since: string | null
          black_player: Json | null
          black_player_id: string | null
          black_time_ms: number
          ended_at: string | null
          created_at: string
          draw_offer: Json | null
          draw_reason: string | null
          draw_declines: Json
          fen: string
          increment_ms: number
          last_move: Json | null
          pgn: string
          matchmaking_open: boolean
          matchmaking_expires_at: string | null
          lobby_open: boolean
          correspondence: boolean
          move_count: number
          opponent_is_bot: boolean
          bot_rating: number | null
          rated_applied: boolean
          rating_black_delta: number | null
          rating_white_delta: number | null
          rematch_offer: Json | null
          rematch_room_id: string | null
          room_id: string
          spectator_count: number
          start_fen: string
          status: string
          time_control_ms: number
          turn: string
          updated_at: string
          version: number
          white_player: Json | null
          white_player_id: string | null
          white_time_ms: number
          winner: string | null
        }
        Insert: {
          active_since?: string | null
          black_player?: Json | null
          black_player_id?: string | null
          black_time_ms?: number
          ended_at?: string | null
          created_at?: string
          draw_offer?: Json | null
          draw_declines?: Json
          draw_reason?: string | null
          fen: string
          increment_ms?: number
          last_move?: Json | null
          matchmaking_open?: boolean
          matchmaking_expires_at?: string | null
          lobby_open?: boolean
          correspondence?: boolean
          move_count?: number
          opponent_is_bot?: boolean
          bot_rating?: number | null
          pgn?: string
          rated_applied?: boolean
          rating_black_delta?: number
          rating_white_delta?: number
          rematch_offer?: Json | null
          rematch_room_id?: string | null
          room_id: string
          spectator_count?: number
          start_fen?: string
          status?: string
          time_control_ms?: number
          turn?: string
          updated_at?: string
          version?: number
          white_player?: Json | null
          white_player_id?: string | null
          white_time_ms?: number
          winner?: string | null
        }
        Update: {
          active_since?: string | null
          black_player?: Json | null
          black_player_id?: string | null
          black_time_ms?: number
          ended_at?: string | null
          created_at?: string
          matchmaking_open?: boolean
          matchmaking_expires_at?: string | null
          lobby_open?: boolean
          correspondence?: boolean
          move_count?: number
          opponent_is_bot?: boolean
          bot_rating?: number | null
          rated_applied?: boolean
          rating_black_delta?: number
          rating_white_delta?: number
          draw_offer?: Json | null
          draw_declines?: Json
          draw_reason?: string | null
          fen?: string
          increment_ms?: number
          last_move?: Json | null
          pgn?: string
          rematch_offer?: Json | null
          rematch_room_id?: string | null
          room_id?: string
          spectator_count?: number
          start_fen?: string
          status?: string
          time_control_ms?: number
          turn?: string
          updated_at?: string
          version?: number
          white_player?: Json | null
          white_player_id?: string | null
          white_time_ms?: number
          winner?: string | null
        }
        Relationships: []
      }
      anti_cheat_settings: {
        Row: {
          armed: boolean
          engine_depth: number
          id: boolean
          min_agreeing_signals: number
          min_baseline_samples: number
          min_games_flagged: number
          min_plies: number
          skip_opening_plies: number
          updated_at: string
          warning_cooldown_days: number
        }
        Insert: {
          armed?: boolean
          engine_depth?: number
          id?: boolean
          min_agreeing_signals?: number
          min_baseline_samples?: number
          min_games_flagged?: number
          min_plies?: number
          skip_opening_plies?: number
          updated_at?: string
          warning_cooldown_days?: number
        }
        Update: {
          armed?: boolean
          engine_depth?: number
          id?: boolean
          min_agreeing_signals?: number
          min_baseline_samples?: number
          min_games_flagged?: number
          min_plies?: number
          skip_opening_plies?: number
          updated_at?: string
          warning_cooldown_days?: number
        }
        Relationships: []
      }
      cheat_reports: {
        Row: {
          created_at: string
          id: number
          reason: string | null
          reported_key: string
          reporter_key: string
          room_id: string
        }
        Insert: {
          created_at?: string
          id?: never
          reason?: string | null
          reported_key: string
          reporter_key: string
          room_id: string
        }
        Update: {
          created_at?: string
          id?: never
          reason?: string | null
          reported_key?: string
          reporter_key?: string
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'cheat_reports_room_id_fkey'
            columns: ['room_id']
            isOneToOne: false
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      game_analysis_queue: {
        Row: {
          attempts: number
          enqueued_at: string
          last_error: string | null
          room_id: string
        }
        Insert: {
          attempts?: number
          enqueued_at?: string
          last_error?: string | null
          room_id: string
        }
        Update: {
          attempts?: number
          enqueued_at?: string
          last_error?: string | null
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'game_analysis_queue_room_id_fkey'
            columns: ['room_id']
            isOneToOne: true
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      game_strength_analyses: {
        Row: {
          analyzed_at: string
          analyzer_version: string
          black_forced_move_ms: number | null
          black_key: string | null
          black_mean_cp_loss: number | null
          black_p25_elo: number | null
          black_p50_elo: number | null
          black_score: number | null
          black_tail_gap: number | null
          black_think_cv: number | null
          black_top_move_rate: number | null
          black_branching_move_ms: number | null
          black_deviation: number | null
          detail: Json
          room_id: string
          verdict: string
          white_forced_move_ms: number | null
          white_key: string | null
          white_mean_cp_loss: number | null
          white_p25_elo: number | null
          white_p50_elo: number | null
          white_score: number | null
          white_tail_gap: number | null
          white_think_cv: number | null
          white_top_move_rate: number | null
          white_branching_move_ms: number | null
          white_deviation: number | null
        }
        Insert: {
          analyzed_at?: string
          analyzer_version: string
          black_forced_move_ms?: number | null
          black_key?: string | null
          black_mean_cp_loss?: number | null
          black_p25_elo?: number | null
          black_p50_elo?: number | null
          black_score?: number | null
          black_tail_gap?: number | null
          black_think_cv?: number | null
          black_top_move_rate?: number | null
          black_branching_move_ms?: number | null
          black_deviation?: number | null
          detail?: Json
          room_id: string
          verdict?: string
          white_forced_move_ms?: number | null
          white_key?: string | null
          white_mean_cp_loss?: number | null
          white_p25_elo?: number | null
          white_p50_elo?: number | null
          white_score?: number | null
          white_tail_gap?: number | null
          white_think_cv?: number | null
          white_top_move_rate?: number | null
          white_branching_move_ms?: number | null
          white_deviation?: number | null
        }
        Update: {
          analyzed_at?: string
          analyzer_version?: string
          black_forced_move_ms?: number | null
          black_key?: string | null
          black_mean_cp_loss?: number | null
          black_p25_elo?: number | null
          black_p50_elo?: number | null
          black_score?: number | null
          black_tail_gap?: number | null
          black_think_cv?: number | null
          black_top_move_rate?: number | null
          black_branching_move_ms?: number | null
          black_deviation?: number | null
          detail?: Json
          room_id?: string
          verdict?: string
          white_forced_move_ms?: number | null
          white_key?: string | null
          white_mean_cp_loss?: number | null
          white_p25_elo?: number | null
          white_p50_elo?: number | null
          white_score?: number | null
          white_tail_gap?: number | null
          white_think_cv?: number | null
          white_top_move_rate?: number | null
          white_branching_move_ms?: number | null
          white_deviation?: number | null
        }
        Relationships: [
          {
            foreignKeyName: 'game_strength_analyses_room_id_fkey'
            columns: ['room_id']
            isOneToOne: true
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      engine_answers: {
        Row: {
          answer_version: string
          computed_at: string
          cp: number
          engine_depth: number
          engine_variant: string
          fen: string
          position_key: string
          san: string
          top_moves: Json
          uci: string
        }
        Insert: {
          answer_version?: string
          computed_at?: string
          cp: number
          engine_depth: number
          engine_variant: string
          fen: string
          position_key: string
          san: string
          top_moves?: Json
          uci: string
        }
        Update: {
          answer_version?: string
          computed_at?: string
          cp?: number
          engine_depth?: number
          engine_variant?: string
          fen?: string
          position_key?: string
          san?: string
          top_moves?: Json
          uci?: string
        }
        Relationships: []
      }
      game_reviews: {
        Row: {
          computed_at: string
          engine_depth: number
          payload: Json
          review_version: string
          room_id: string
        }
        Insert: {
          computed_at?: string
          engine_depth: number
          payload: Json
          review_version: string
          room_id: string
        }
        Update: {
          computed_at?: string
          engine_depth?: number
          payload?: Json
          review_version?: string
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'game_reviews_room_id_fkey'
            columns: ['room_id']
            isOneToOne: true
            referencedRelation: 'games'
            referencedColumns: ['room_id']
          }
        ]
      }
      guest_ratings: {
        Row: {
          client_id: string
          games_played: number
          rating: number
          updated_at: string
        }
        Insert: {
          client_id: string
          games_played?: number
          rating?: number
          updated_at?: string
        }
        Update: {
          client_id?: string
          games_played?: number
          rating?: number
          updated_at?: string
        }
        Relationships: []
      }
      player_strength_profiles: {
        Row: {
          baseline_elo: number | null
          baseline_mad: number
          baseline_samples: number
          baseline_updated_at: string | null
          clean_plays: number
          created_at: string
          flagged_plays: number
          last_warned_at: string | null
          player_key: string
          quality_m2: number | null
          quality_mean: number | null
          quality_samples: number
          reports_received: number
          updated_at: string
          warnings_issued: number
        }
        Insert: {
          baseline_elo?: number | null
          baseline_mad?: number
          baseline_samples?: number
          baseline_updated_at?: string | null
          clean_plays?: number
          created_at?: string
          flagged_plays?: number
          last_warned_at?: string | null
          player_key: string
          quality_m2?: number | null
          quality_mean?: number | null
          quality_samples?: number
          reports_received?: number
          updated_at?: string
          warnings_issued?: number
        }
        Update: {
          baseline_elo?: number | null
          baseline_mad?: number
          baseline_samples?: number
          baseline_updated_at?: string | null
          clean_plays?: number
          flagged_plays?: number
          last_warned_at?: string | null
          player_key?: string
          quality_m2?: number | null
          quality_mean?: number | null
          quality_samples?: number
          reports_received?: number
          updated_at?: string
          warnings_issued?: number
        }
        Relationships: []
      }
      puzzle_ratings: {
        Row: {
          attempt_count: number
          best_streak: number
          deviation: number
          last_played_at: string | null
          player_key: string
          rating: number
          solved_count: number
          streak: number
          updated_at: string
          volatility: number
        }
        Insert: {
          attempt_count?: number
          best_streak?: number
          deviation?: number
          last_played_at?: string | null
          player_key: string
          rating?: number
          solved_count?: number
          streak?: number
          updated_at?: string
          volatility?: number
        }
        Update: {
          attempt_count?: number
          best_streak?: number
          deviation?: number
          last_played_at?: string | null
          player_key?: string
          rating?: number
          solved_count?: number
          streak?: number
          updated_at?: string
          volatility?: number
        }
        Relationships: []
      }
      puzzle_seen: {
        Row: {
          attempts: number
          first_seen_at: string
          hint_used: boolean
          player_key: string
          puzzle_id: string
          puzzle_rating: number | null
          rating_at_time: number | null
          rating_delta: number | null
          solved: boolean
          solved_at: string | null
          updated_at: string
        }
        Insert: {
          attempts?: number
          first_seen_at?: string
          hint_used?: boolean
          player_key: string
          puzzle_id: string
          puzzle_rating?: number | null
          rating_at_time?: number | null
          rating_delta?: number | null
          solved?: boolean
          solved_at?: string | null
          updated_at?: string
        }
        Update: {
          attempts?: number
          first_seen_at?: string
          hint_used?: boolean
          player_key?: string
          puzzle_id?: string
          puzzle_rating?: number | null
          rating_at_time?: number | null
          rating_delta?: number | null
          solved?: boolean
          solved_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      player_puzzles: {
        Row: {
          created_at: string
          fen: string
          game_url: string | null
          id: string
          moves: string[]
          player_key: string
          rating: number
          rating_deviation: number
          setup_san: string | null
          solution_san: string | null
          solver_color: string
          source: string
          source_game_id: string
          source_ply: number
          themes: string[]
        }
        Insert: {
          created_at?: string
          fen: string
          game_url?: string | null
          id: string
          moves: string[]
          player_key: string
          rating: number
          rating_deviation?: number
          setup_san?: string | null
          solution_san?: string | null
          solver_color: string
          source: string
          source_game_id: string
          source_ply: number
          themes?: string[]
        }
        Update: {
          created_at?: string
          fen?: string
          game_url?: string | null
          id?: string
          moves?: string[]
          player_key?: string
          rating?: number
          rating_deviation?: number
          setup_san?: string | null
          solution_san?: string | null
          solver_color?: string
          source?: string
          source_game_id?: string
          source_ply?: number
          themes?: string[]
        }
        Relationships: []
      }
      account_links: {
        Row: {
          auto_sync: boolean
          avatar_url: string | null
          country: string | null
          created_at: string
          display_name: string | null
          external_id: string | null
          external_username: string
          id: string
          imported_game_count: number
          joined_at: string | null
          last_imported_at: string | null
          merge_history: boolean
          last_sync_error: string | null
          last_synced_at: string | null
          owner_kind: string
          owner_username: string
          provider: string
          ratings: Json
          stats: Json
          title: string | null
          token_ciphertext: string | null
          token_created_at: string | null
          updated_at: string
          verification_method: string
          verified: boolean
        }
        Insert: {
          auto_sync?: boolean
          avatar_url?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          external_id?: string | null
          external_username: string
          id?: string
          imported_game_count?: number
          joined_at?: string | null
          last_imported_at?: string | null
          merge_history?: boolean
          last_sync_error?: string | null
          last_synced_at?: string | null
          owner_kind?: string
          owner_username: string
          provider: string
          ratings?: Json
          stats?: Json
          title?: string | null
          token_ciphertext?: string | null
          token_created_at?: string | null
          updated_at?: string
          verification_method?: string
          verified?: boolean
        }
        Update: {
          auto_sync?: boolean
          avatar_url?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          external_id?: string | null
          external_username?: string
          id?: string
          imported_game_count?: number
          joined_at?: string | null
          last_imported_at?: string | null
          merge_history?: boolean
          last_sync_error?: string | null
          last_synced_at?: string | null
          owner_kind?: string
          owner_username?: string
          provider?: string
          ratings?: Json
          stats?: Json
          title?: string | null
          token_ciphertext?: string | null
          token_created_at?: string | null
          updated_at?: string
          verification_method?: string
          verified?: boolean
        }
        Relationships: []
      }
      imported_games: {
        Row: {
          accuracy: number | null
          eco: string | null
          external_game_id: string
          id: string
          imported_at: string
          link_id: string
          move_count: number | null
          opponent_rating: number | null
          opponent_username: string | null
          opening: string | null
          owner_color: string | null
          owner_rating: number | null
          played_at: string | null
          provider: string
          rated: boolean | null
          result: string
          rules: string | null
          time_class: string | null
          time_control: string | null
          url: string | null
        }
        Insert: {
          accuracy?: number | null
          eco?: string | null
          external_game_id: string
          id?: string
          imported_at?: string
          link_id: string
          move_count?: number | null
          opponent_rating?: number | null
          opponent_username?: string | null
          opening?: string | null
          owner_color?: string | null
          owner_rating?: number | null
          played_at?: string | null
          provider: string
          rated?: boolean | null
          result?: string
          rules?: string | null
          time_class?: string | null
          time_control?: string | null
          url?: string | null
        }
        Update: {
          accuracy?: number | null
          eco?: string | null
          external_game_id?: string
          id?: string
          imported_at?: string
          link_id?: string
          move_count?: number | null
          opponent_rating?: number | null
          opponent_username?: string | null
          opening?: string | null
          owner_color?: string | null
          owner_rating?: number | null
          played_at?: string | null
          provider?: string
          rated?: boolean | null
          result?: string
          rules?: string | null
          time_class?: string | null
          time_control?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'imported_games_link_id_fkey'
            columns: ['link_id']
            isOneToOne: false
            referencedRelation: 'account_links'
            referencedColumns: ['id']
          }
        ]
      }
      sync_import_jobs: {
        Row: {
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          link_id: string
          max_games: number | null
          owner_kind: string
          owner_username: string
          provider: string
          scanned: number
          skipped: number
          started_at: string | null
          status: string
          stored: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          link_id: string
          max_games?: number | null
          owner_kind?: string
          owner_username: string
          provider: string
          scanned?: number
          skipped?: number
          started_at?: string | null
          status?: string
          stored?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          link_id?: string
          max_games?: number | null
          owner_kind?: string
          owner_username?: string
          provider?: string
          scanned?: number
          skipped?: number
          started_at?: string | null
          status?: string
          stored?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'sync_import_jobs_link_id_fkey'
            columns: ['link_id']
            isOneToOne: false
            referencedRelation: 'account_links'
            referencedColumns: ['id']
          }
        ]
      }
      sync_link_history: {
        Row: {
          external_id: string | null
          external_username: string
          id: string
          linked_at: string
          owner_kind: string
          owner_username: string
          provider: string
        }
        Insert: {
          external_id?: string | null
          external_username: string
          id?: string
          linked_at?: string
          owner_kind?: string
          owner_username: string
          provider: string
        }
        Update: {
          external_id?: string | null
          external_username?: string
          id?: string
          linked_at?: string
          owner_kind?: string
          owner_username?: string
          provider?: string
        }
        Relationships: []
      }
      visit_daily: {
        Row: {
          city: string
          country: string
          day: string
          device: string
          os: string
          path: string
          seconds: number
          updated_at: string
          views: number
        }
        Insert: {
          city?: string
          country?: string
          day: string
          device?: string
          os?: string
          path: string
          seconds?: number
          updated_at?: string
          views?: number
        }
        Update: {
          city?: string
          country?: string
          day?: string
          device?: string
          os?: string
          path?: string
          seconds?: number
          updated_at?: string
          views?: number
        }
        Relationships: []
      }
    }
    Views: Record<never, never>
    Functions: {
      replace_profile_graph: {
        Args: { p_users: Json }
        Returns: undefined
      }
      create_game: {
        Args: {
          p_room_id: string
          p_fen: string
          p_time_control_ms: number
          p_increment_ms: number
          p_status?: string
          p_matchmaking_open?: boolean
          p_matchmaking_expires_at?: string | null
          p_opponent_is_bot?: boolean
          p_bot_rating?: number | null
          p_lobby_open?: boolean
          p_correspondence?: boolean
          correspondence?: boolean
          p_white_player?: Json
          p_black_player?: Json
          p_white_player_id?: string | null
          p_black_player_id?: string | null
        }
        Returns: Database['public']['Tables']['games']['Row']
      }
      join_game: {
        Args: {
          p_room_id: string
          p_player: Json
          p_player_id: string
          p_expected_version: number
        }
        Returns: Database['public']['Tables']['games']['Row']
      }
      apply_game_move: {
        Args: {
          p_room_id: string
          p_from: string
          p_to: string
          p_san: string
          p_piece: string
          p_fen: string
          p_pgn: string
          p_turn: string
          p_white_time_ms: number | null
          p_black_time_ms: number | null
          p_increment_ms: number
          p_expected_version: number
          p_winner?: string | null
          p_draw_reason?: string | null
          p_last_move?: Json | null
          p_active_since?: string | null
          p_status?: string
          p_clear_draw_offer?: boolean
          p_moved_color?: string | null
          p_lag_refund_ms?: number | null
          p_lag_claim_ms?: number | null
        }
        Returns: Database['public']['Tables']['games']['Row']
      }
      read_game_clock: {
        Args: {
          p_room_id: string
        }
        Returns: Json
      }
      db_clock_ms: {
        Args: Record<string, never>
        Returns: number
      }
      finish_game: {
        Args: {
          p_room_id: string
          p_winner?: string | null
          p_draw_reason?: string | null
          p_status?: string
        }
        Returns: Database['public']['Tables']['games']['Row']
      }
      set_game_offer: {
        Args: {
          p_room_id: string
          p_kind: string
          p_offer?: Json | null
          p_expected_version?: number | null
        }
        Returns: Database['public']['Tables']['games']['Row']
      }
      add_game_chat: {
        Args: {
          p_room_id: string
          p_id: string
          p_sender_color: string
          p_sender_name: string
          p_type: string
          p_value: string
        }
        Returns: Database['public']['Tables']['game_chat']['Row']
      }
      prune_stale_games: {
        Args: { p_interval?: string }
        Returns: number
      }
      prune_abandoned_rooms: {
        Args: { p_interval?: string }
        Returns: number
      }
      prune_client_events: {
        Args: { p_retain_days?: number }
        Returns: number
      }
      prune_client_events_batch: {
        Args: { p_retain_days?: number; p_batch_size?: number }
        Returns: number
      }
      consume_daily_usage: {
        Args: {
          p_identity: string
          p_feature: string
          p_limit: number
          p_event_id?: string | null
        }
        Returns: {
          allowed: boolean
          used: number
          max_allowed: number
          reset_at: string | null
        }[]
      }
      prune_daily_usage: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      close_private_waiting_rooms: {
        Args: { p_client_id: string }
        Returns: number
      }
      record_visit: {
        Args: {
          p_path: string
          p_device?: string
          p_os?: string
          p_country?: string
          p_city?: string
          p_seconds?: number
        }
        Returns: undefined
      }
      prune_visit_daily: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      close_stale_games: {
        Args: { p_abandoned_after?: string; p_batch_limit?: number }
        Returns: {
          closed_waiting: number
          closed_flag_fall: number
          closed_abandoned: number
          closed_no_contest: number
        }[]
      }
      list_open_bot_games: {
        Args: { p_client_id: string; p_limit?: number }
        Returns: {
          room_id: string
          bot_rating: number | null
          opponent_name: string | null
          ply: number
          updated_at: string
        }[]
      }
      close_previous_bot_games: {
        Args: { p_client_id: string; p_except_room_id?: string | null }
        Returns: number
      }
      close_idle_bot_games: {
        Args: { p_idle_after?: string; p_batch_limit?: number }
        Returns: number
      }
      close_abandoned_classrooms: {
        Args: { p_idle_after?: string; p_batch_limit?: number }
        Returns: number
      }
      reopen_bot_game: {
        Args: { p_room_id: string; p_client_id: string }
        Returns: boolean
      }
      first_move_seconds: {
        Args: { p_time_control_ms: number }
        Returns: number
      }
      start_first_move_timer: {
        Args: { p_room_id: string }
        Returns: undefined
      }
      first_move_state: {
        Args: { p_room_id: string }
        Returns: {
          ms_left: number | null
          seconds: number | null
          aborted: boolean
          white_ms_left: number | null
          white_seconds: number | null
          white_aborted: boolean
          black_ms_left: number | null
          black_seconds: number | null
          black_aborted: boolean
        }[]
      }
      abort_expired_first_moves: {
        Args: Record<PropertyKey, never>
        Returns: { room_id: string }[]
      }
      abort_first_move_by_player: {
        Args: { p_room_id: string; p_player_id: string }
        Returns: boolean
      }
      expire_first_move_timer: {
        Args: { p_room_id: string }
        Returns: boolean
      }
      is_seated_in_game: {
        Args: { p_room_id: string }
        Returns: boolean
      }
      room_id_from_channel: {
        Args: { p_channel: string }
        Returns: string | null
      }
      token_hash: {
        Args: { p_token: string }
        Returns: string
      }
      issue_warning: {
        Args: { p_player_key: string }
        Returns: number
      }
      void_game_rating: {
        Args: { p_reason: string; p_room_id: string }
        Returns: boolean
      }
      submit_cheat_report: {
        Args: {
          p_reason: string
          p_reported_key: string
          p_reporter_key: string
          p_room_id: string
        }
        Returns: boolean
      }
      increment_reports_received: {
        Args: { p_player_key: string }
        Returns: undefined
      }
      increment_feature_usage: {
        Args: { p_feature: string }
        Returns: undefined
      }
      create_game_with_start_fen: {
        Args: {
          p_black_player?: Json
          p_black_player_id?: string
          p_fen: string
          p_increment_ms: number
          p_matchmaking_open?: boolean
          p_opponent_is_bot?: boolean
          p_room_id: string
          p_start_fen?: string
          p_status?: string
          p_time_control_ms: number
          p_white_player?: Json
          p_white_player_id?: string
        }
        Returns: Json
      }
      set_game_start_fen: {
        Args: { p_room_id: string; p_start_fen: string }
        Returns: undefined
      }
      create_game_session: {
        Args: {
          p_token: string
          p_room_id: string
          p_player_id: string
          p_player_name: string
          p_color: string
          p_client_id?: string
        }
        Returns: Database['public']['Tables']['game_sessions']['Row']
      }
      resolve_game_session: {
        Args: { p_room_id: string; p_token: string }
        Returns: Database['public']['Tables']['game_sessions']['Row']
      }
      list_lobby_games: {
        Args: { p_limit?: number; p_client_id?: string | null; p_correspondence?: boolean }
        Returns: {
          out_room_id: string
          out_player_name: string
          out_time_control_ms: number
          out_increment_ms: number
          out_created_at: string
          out_is_own: boolean
        }[]
      }
      claim_waiting_room: {
        Args: {
          p_player_id: string
          p_player_name: string
          p_time_control_ms: number
          p_client_id?: string | null
          p_increment_ms: number
          p_match_any_time_control?: boolean
          p_exclude_room_id?: string | null
          p_player_rating?: number | null
        }
        Returns: {
          out_color: string
          out_room_id: string
          out_status: string
          out_version: number
        }[]
      }
      apply_rated_result: {
        Args: { p_result: string; p_room_id: string }
        Returns: undefined
      }
      get_rating: {
        Args: { p_player_key: string }
        Returns: {
          games_played: number
          rating: number
        }[]
      }
      get_category_ratings: {
        Args: { p_player_key: string }
        Returns: {
          category: string
          rating: number
          games_played: number
        }[]
      }
      get_category_rating_history: {
        Args: { p_player_key: string; p_days?: number }
        Returns: {
          category: string
          rating: number
          recorded_at: string
        }[]
      }
      record_profile_view: {
        Args: { p_profile_key: string; p_viewer_key: string }
        Returns: undefined
      }
      get_profile_views: {
        Args: { p_player_key: string }
        Returns: number
      }
      seat_rating: {
        Args: { p_color: string; p_room_id: string }
        Returns: number
      }
      set_guest_starting_rating: {
        Args: { p_client_id: string; p_rating: number }
        Returns: undefined
      }
      // Puzzle ratings. Separate from get_rating above on purpose: this is how
      // well a player solves puzzles, not how well they play.
      get_puzzle_rating: {
        Args: { p_player_key: string }
        Returns: Json
      }
      puzzle_seen_ids: {
        Args: { p_player_key: string }
        Returns: string[]
      }
      puzzle_player_key: {
        Args: { p_player_key: string }
        Returns: string
      }
      puzzle_glicko_update: {
        Args: {
          p_idle_periods?: number
          p_puzzle_deviation: number
          p_puzzle_rating: number
          p_rating: number
          p_score: number
          p_deviation: number
          p_volatility: number
        }
        Returns: {
          rating: number
          deviation: number
          volatility: number
          expected: number
        }[]
      }
      puzzle_glicko_f: {
        Args: {
          p_x: number
          p_delta: number
          p_phi: number
          p_a: number
          p_v: number
        }
        Returns: number
      }
      apply_puzzle_result: {
        Args: {
          p_hint_used?: boolean
          p_player_key: string
          p_puzzle_deviation: number
          p_puzzle_id: string
          p_puzzle_rating: number
          p_solved: boolean
        }
        Returns: Json
      }
      accept_rematch: {
        Args: {
          p_old_room_id: string
          p_new_room_id: string
          p_white_player_id: string
          p_white_player_name: string
          p_black_player_id: string
          p_black_player_name: string
          p_time_control_ms: number
          p_increment_ms: number
          p_start_fen: string
        }
        Returns: Database['public']['Tables']['games']['Row']
      }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DatabaseWithoutInternals
    ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DatabaseWithoutInternals
    ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
        Update: infer U
      }
      ? U
      : never
    : never
