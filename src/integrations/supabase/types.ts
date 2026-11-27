export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      albums: {
        Row: {
          artist_id: string
          cover_url: string | null
          created_at: string
          description: string | null
          featured: boolean
          genre: string | null
          id: string
          price: number
          release_date: string | null
          status: string
          title: string
        }
        Insert: {
          artist_id: string
          cover_url?: string | null
          created_at?: string
          description?: string | null
          featured?: boolean
          genre?: string | null
          id?: string
          price?: number
          release_date?: string | null
          status?: string
          title: string
        }
        Update: {
          artist_id?: string
          cover_url?: string | null
          created_at?: string
          description?: string | null
          featured?: boolean
          genre?: string | null
          id?: string
          price?: number
          release_date?: string | null
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "albums_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
        ]
      }
      artist_followers: {
        Row: {
          artist_id: string
          created_at: string
          id: string
          user_id: string
        }
        Insert: {
          artist_id: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          artist_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "artist_followers_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
        ]
      }
      artists: {
        Row: {
          accepts_collabs: boolean
          available_for_features: boolean
          avatar_url: string | null
          bio: string | null
          cover_url: string | null
          created_at: string
          feature_rate: number | null
          follower_count: number
          genre: string | null
          id: string
          label_id: string | null
          monthly_listeners: number
          name: string
          social_links: Json
          status: string
          updated_at: string
          user_id: string
          verification_status: string
          verified: boolean
        }
        Insert: {
          accepts_collabs?: boolean
          available_for_features?: boolean
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string
          feature_rate?: number | null
          follower_count?: number
          genre?: string | null
          id?: string
          label_id?: string | null
          monthly_listeners?: number
          name: string
          social_links?: Json
          status?: string
          updated_at?: string
          user_id: string
          verification_status?: string
          verified?: boolean
        }
        Update: {
          accepts_collabs?: boolean
          available_for_features?: boolean
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string
          feature_rate?: number | null
          follower_count?: number
          genre?: string | null
          id?: string
          label_id?: string | null
          monthly_listeners?: number
          name?: string
          social_links?: Json
          status?: string
          updated_at?: string
          user_id?: string
          verification_status?: string
          verified?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "artists_label_id_fkey"
            columns: ["label_id"]
            isOneToOne: false
            referencedRelation: "labels"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          id: string
          meta: Json
          target_id: string | null
          target_type: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          id?: string
          meta?: Json
          target_id?: string | null
          target_type?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: string
          meta?: Json
          target_id?: string | null
          target_type?: string | null
        }
        Relationships: []
      }
      featured_slots: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          image_url: string | null
          position: number
          slot_type: string
          starts_at: string
          subtitle: string | null
          target_id: string
          target_type: string
          title: string | null
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_url?: string | null
          position?: number
          slot_type: string
          starts_at?: string
          subtitle?: string | null
          target_id: string
          target_type: string
          title?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_url?: string | null
          position?: number
          slot_type?: string
          starts_at?: string
          subtitle?: string | null
          target_id?: string
          target_type?: string
          title?: string | null
        }
        Relationships: []
      }
      hero_carousel_slides: {
        Row: {
          active: boolean
          created_at: string
          cta_external: boolean
          cta_link: string
          cta_text: string
          description: string
          id: string
          image_url: string
          link_target: string
          position: number
          title: string
          updated_at: string
          video_url: string | null
        }
        Insert: {
          active?: boolean
          created_at?: string
          cta_external?: boolean
          cta_link: string
          cta_text: string
          description: string
          id?: string
          image_url: string
          link_target?: string
          position?: number
          title: string
          updated_at?: string
          video_url?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          cta_external?: boolean
          cta_link?: string
          cta_text?: string
          description?: string
          id?: string
          image_url?: string
          link_target?: string
          position?: number
          title?: string
          updated_at?: string
          video_url?: string | null
        }
        Relationships: []
      }
      home_carousel_items: {
        Row: {
          carousel_id: string
          created_at: string
          id: string
          image_url: string
          link_url: string
          position: number
          subtitle: string | null
          title: string
        }
        Insert: {
          carousel_id: string
          created_at?: string
          id?: string
          image_url: string
          link_url: string
          position?: number
          subtitle?: string | null
          title: string
        }
        Update: {
          carousel_id?: string
          created_at?: string
          id?: string
          image_url?: string
          link_url?: string
          position?: number
          subtitle?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "home_carousel_items_carousel_id_fkey"
            columns: ["carousel_id"]
            isOneToOne: false
            referencedRelation: "home_carousels"
            referencedColumns: ["id"]
          },
        ]
      }
      home_carousels: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          id: string
          position: number
          show_all_link: string | null
          subtitle: string | null
          title: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          position?: number
          show_all_link?: string | null
          subtitle?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          position?: number
          show_all_link?: string | null
          subtitle?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      invitations: {
        Row: {
          created_at: string
          from_user_id: string | null
          id: string
          kind: string
          payload: Json
          responded_at: string | null
          status: string
          to_email: string | null
          to_user_id: string | null
        }
        Insert: {
          created_at?: string
          from_user_id?: string | null
          id?: string
          kind: string
          payload?: Json
          responded_at?: string | null
          status?: string
          to_email?: string | null
          to_user_id?: string | null
        }
        Update: {
          created_at?: string
          from_user_id?: string | null
          id?: string
          kind?: string
          payload?: Json
          responded_at?: string | null
          status?: string
          to_email?: string | null
          to_user_id?: string | null
        }
        Relationships: []
      }
      label_artists: {
        Row: {
          artist_id: string
          created_at: string
          id: string
          joined_at: string | null
          label_id: string
          royalty_pct: number
          status: string
        }
        Insert: {
          artist_id: string
          created_at?: string
          id?: string
          joined_at?: string | null
          label_id: string
          royalty_pct?: number
          status?: string
        }
        Update: {
          artist_id?: string
          created_at?: string
          id?: string
          joined_at?: string | null
          label_id?: string
          royalty_pct?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "label_artists_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "label_artists_label_id_fkey"
            columns: ["label_id"]
            isOneToOne: false
            referencedRelation: "labels"
            referencedColumns: ["id"]
          },
        ]
      }
      labels: {
        Row: {
          bio: string | null
          commission_pct: number
          contact_email: string | null
          created_at: string
          id: string
          logo_url: string | null
          name: string
          owner_user_id: string
          slug: string
          status: string
          updated_at: string
        }
        Insert: {
          bio?: string | null
          commission_pct?: number
          contact_email?: string | null
          created_at?: string
          id?: string
          logo_url?: string | null
          name: string
          owner_user_id: string
          slug: string
          status?: string
          updated_at?: string
        }
        Update: {
          bio?: string | null
          commission_pct?: number
          contact_email?: string | null
          created_at?: string
          id?: string
          logo_url?: string | null
          name?: string
          owner_user_id?: string
          slug?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          id: string
          link: string | null
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          link?: string | null
          read_at?: string | null
          title: string
          type?: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          link?: string | null
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      payment_methods: {
        Row: {
          category: string
          code: string
          created_at: string
          id: string
          is_enabled: boolean
          label: string
          lenco_operator: string | null
          logo_url: string | null
          sort_order: number
        }
        Insert: {
          category?: string
          code: string
          created_at?: string
          id?: string
          is_enabled?: boolean
          label: string
          lenco_operator?: string | null
          logo_url?: string | null
          sort_order?: number
        }
        Update: {
          category?: string
          code?: string
          created_at?: string
          id?: string
          is_enabled?: boolean
          label?: string
          lenco_operator?: string | null
          logo_url?: string | null
          sort_order?: number
        }
        Relationships: []
      }
      payment_transactions: {
        Row: {
          amount: number
          created_at: string
          currency: string
          id: string
          item_id: string | null
          item_type: string
          metadata: Json
          method_code: string
          provider: string
          provider_ref: string | null
          provider_token: string | null
          status: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          amount: number
          created_at?: string
          currency?: string
          id?: string
          item_id?: string | null
          item_type: string
          metadata?: Json
          method_code: string
          provider?: string
          provider_ref?: string | null
          provider_token?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          id?: string
          item_id?: string | null
          item_type?: string
          metadata?: Json
          method_code?: string
          provider?: string
          provider_ref?: string | null
          provider_token?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      payouts: {
        Row: {
          amount: number
          artist_id: string | null
          destination: string
          gross_amount: number | null
          id: string
          label_fee: number | null
          label_id: string | null
          method_code: string
          net_amount: number | null
          notes: string | null
          period_end: string | null
          period_start: string | null
          platform_fee: number | null
          processed_at: string | null
          processed_by: string | null
          requested_at: string
          status: string
        }
        Insert: {
          amount: number
          artist_id?: string | null
          destination: string
          gross_amount?: number | null
          id?: string
          label_fee?: number | null
          label_id?: string | null
          method_code: string
          net_amount?: number | null
          notes?: string | null
          period_end?: string | null
          period_start?: string | null
          platform_fee?: number | null
          processed_at?: string | null
          processed_by?: string | null
          requested_at?: string
          status?: string
        }
        Update: {
          amount?: number
          artist_id?: string | null
          destination?: string
          gross_amount?: number | null
          id?: string
          label_fee?: number | null
          label_id?: string | null
          method_code?: string
          net_amount?: number | null
          notes?: string | null
          period_end?: string | null
          period_start?: string | null
          platform_fee?: number | null
          processed_at?: string | null
          processed_by?: string | null
          requested_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "payouts_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payouts_label_id_fkey"
            columns: ["label_id"]
            isOneToOne: false
            referencedRelation: "labels"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      play_history: {
        Row: {
          id: string
          played_at: string
          progress_seconds: number
          song_id: string
          user_id: string
        }
        Insert: {
          id?: string
          played_at?: string
          progress_seconds?: number
          song_id: string
          user_id: string
        }
        Update: {
          id?: string
          played_at?: string
          progress_seconds?: number
          song_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "play_history_song_id_fkey"
            columns: ["song_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id"]
          },
        ]
      }
      playlist_songs: {
        Row: {
          added_at: string
          id: string
          playlist_id: string
          position: number
          song_id: string
        }
        Insert: {
          added_at?: string
          id?: string
          playlist_id: string
          position?: number
          song_id: string
        }
        Update: {
          added_at?: string
          id?: string
          playlist_id?: string
          position?: number
          song_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "playlist_songs_playlist_id_fkey"
            columns: ["playlist_id"]
            isOneToOne: false
            referencedRelation: "playlists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "playlist_songs_song_id_fkey"
            columns: ["song_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id"]
          },
        ]
      }
      playlists: {
        Row: {
          cover_url: string | null
          created_at: string
          description: string | null
          id: string
          is_public: boolean
          name: string
          user_id: string
        }
        Insert: {
          cover_url?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_public?: boolean
          name: string
          user_id: string
        }
        Update: {
          cover_url?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_public?: boolean
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string
          current_subscription_id: string | null
          full_name: string | null
          id: string
          location: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          current_subscription_id?: string | null
          full_name?: string | null
          id?: string
          location?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          current_subscription_id?: string | null
          full_name?: string | null
          id?: string
          location?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      purchases: {
        Row: {
          album_id: string | null
          amount: number
          created_at: string
          id: string
          payment_method: string
          song_id: string | null
          status: string
          transaction_ref: string | null
          user_id: string
        }
        Insert: {
          album_id?: string | null
          amount: number
          created_at?: string
          id?: string
          payment_method?: string
          song_id?: string | null
          status?: string
          transaction_ref?: string | null
          user_id: string
        }
        Update: {
          album_id?: string | null
          amount?: number
          created_at?: string
          id?: string
          payment_method?: string
          song_id?: string | null
          status?: string
          transaction_ref?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchases_album_id_fkey"
            columns: ["album_id"]
            isOneToOne: false
            referencedRelation: "albums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_song_id_fkey"
            columns: ["song_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id"]
          },
        ]
      }
      revenue_splits: {
        Row: {
          amount: number
          artist_id: string | null
          created_at: string
          id: string
          label_id: string | null
          payee_role: string
          payee_user_id: string | null
          pct: number
          transaction_id: string
        }
        Insert: {
          amount: number
          artist_id?: string | null
          created_at?: string
          id?: string
          label_id?: string | null
          payee_role: string
          payee_user_id?: string | null
          pct: number
          transaction_id: string
        }
        Update: {
          amount?: number
          artist_id?: string | null
          created_at?: string
          id?: string
          label_id?: string | null
          payee_role?: string
          payee_user_id?: string | null
          pct?: number
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "revenue_splits_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revenue_splits_label_id_fkey"
            columns: ["label_id"]
            isOneToOne: false
            referencedRelation: "labels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revenue_splits_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_albums: {
        Row: {
          album_id: string
          created_at: string
          id: string
          user_id: string
        }
        Insert: {
          album_id: string
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          album_id?: string
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_albums_album_id_fkey"
            columns: ["album_id"]
            isOneToOne: false
            referencedRelation: "albums"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_playlists: {
        Row: {
          created_at: string
          id: string
          playlist_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          playlist_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          playlist_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_playlists_playlist_id_fkey"
            columns: ["playlist_id"]
            isOneToOne: false
            referencedRelation: "playlists"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_tracks: {
        Row: {
          created_at: string
          id: string
          song_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          song_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          song_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_tracks_song_id_fkey"
            columns: ["song_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id"]
          },
        ]
      }
      song_collaborators: {
        Row: {
          accepted: boolean
          artist_id: string | null
          created_at: string
          credit_name: string | null
          id: string
          invited_by: string | null
          role: string
          song_id: string
          split_pct: number
        }
        Insert: {
          accepted?: boolean
          artist_id?: string | null
          created_at?: string
          credit_name?: string | null
          id?: string
          invited_by?: string | null
          role?: string
          song_id: string
          split_pct?: number
        }
        Update: {
          accepted?: boolean
          artist_id?: string | null
          created_at?: string
          credit_name?: string | null
          id?: string
          invited_by?: string | null
          role?: string
          song_id?: string
          split_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "song_collaborators_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "song_collaborators_song_id_fkey"
            columns: ["song_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id"]
          },
        ]
      }
      songs: {
        Row: {
          album_id: string | null
          allow_collab_requests: boolean
          artist_id: string
          audio_url: string | null
          cover_url: string | null
          created_at: string
          duration: number | null
          explicit: boolean
          genre: string | null
          id: string
          is_trending: boolean
          label_id: string | null
          play_count: number
          price: number | null
          release_date: string | null
          status: string
          title: string
          track_number: number | null
        }
        Insert: {
          album_id?: string | null
          allow_collab_requests?: boolean
          artist_id: string
          audio_url?: string | null
          cover_url?: string | null
          created_at?: string
          duration?: number | null
          explicit?: boolean
          genre?: string | null
          id?: string
          is_trending?: boolean
          label_id?: string | null
          play_count?: number
          price?: number | null
          release_date?: string | null
          status?: string
          title: string
          track_number?: number | null
        }
        Update: {
          album_id?: string | null
          allow_collab_requests?: boolean
          artist_id?: string
          audio_url?: string | null
          cover_url?: string | null
          created_at?: string
          duration?: number | null
          explicit?: boolean
          genre?: string | null
          id?: string
          is_trending?: boolean
          label_id?: string | null
          play_count?: number
          price?: number | null
          release_date?: string | null
          status?: string
          title?: string
          track_number?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "songs_album_id_fkey"
            columns: ["album_id"]
            isOneToOne: false
            referencedRelation: "albums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "songs_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "songs_label_id_fkey"
            columns: ["label_id"]
            isOneToOne: false
            referencedRelation: "labels"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_plans: {
        Row: {
          code: string
          created_at: string
          description: string | null
          features: Json
          id: string
          interval: string
          is_active: boolean
          name: string
          price_zmw: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          features?: Json
          id?: string
          interval?: string
          is_active?: boolean
          name: string
          price_zmw?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          features?: Json
          id?: string
          interval?: string
          is_active?: boolean
          name?: string
          price_zmw?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          auto_renew: boolean
          created_at: string
          expires_at: string | null
          id: string
          payment_method: string | null
          plan: string
          started_at: string
          status: string
          user_id: string
        }
        Insert: {
          auto_renew?: boolean
          created_at?: string
          expires_at?: string | null
          id?: string
          payment_method?: string | null
          plan?: string
          started_at?: string
          status?: string
          user_id: string
        }
        Update: {
          auto_renew?: boolean
          created_at?: string
          expires_at?: string | null
          id?: string
          payment_method?: string | null
          plan?: string
          started_at?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      support_messages: {
        Row: {
          created_at: string
          email: string
          id: string
          message: string
          name: string
          resolved_at: string | null
          resolved_by: string | null
          status: string
          subject: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          message: string
          name: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          subject?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          message?: string
          name?: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          subject?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      tkt_checkins: {
        Row: {
          created_at: string
          event_id: string | null
          id: string
          method: string
          result: string
          scanned_by: string | null
          ticket_id: string | null
        }
        Insert: {
          created_at?: string
          event_id?: string | null
          id?: string
          method?: string
          result: string
          scanned_by?: string | null
          ticket_id?: string | null
        }
        Update: {
          created_at?: string
          event_id?: string | null
          id?: string
          method?: string
          result?: string
          scanned_by?: string | null
          ticket_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tkt_checkins_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_checkins_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "tkt_gate_tickets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_checkins_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "tkt_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_email_log: {
        Row: {
          created_at: string
          error: string | null
          event_id: string
          id: string
          kind: string
          order_id: string
          provider_id: string | null
          sent_at: string | null
          status: string
          to_email: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          event_id: string
          id?: string
          kind: string
          order_id: string
          provider_id?: string | null
          sent_at?: string | null
          status?: string
          to_email: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          event_id?: string
          id?: string
          kind?: string
          order_id?: string
          provider_id?: string | null
          sent_at?: string | null
          status?: string
          to_email?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_email_log_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_email_log_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "tkt_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_event_door_staff: {
        Row: {
          created_at: string
          created_by: string | null
          event_id: string
          id: string
          label: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          event_id: string
          id?: string
          label?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          event_id?: string
          id?: string
          label?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_event_door_staff_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_event_reminders: {
        Row: {
          event_id: string
          sent_at: string
        }
        Insert: {
          event_id: string
          sent_at?: string
        }
        Update: {
          event_id?: string
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_event_reminders_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_event_views: {
        Row: {
          day: string
          event_id: string
          views: number
        }
        Insert: {
          day: string
          event_id: string
          views?: number
        }
        Update: {
          day?: string
          event_id?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "tkt_event_views_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_events: {
        Row: {
          cover_image_url: string | null
          created_at: string
          currency: string
          description: string | null
          ends_at: string | null
          id: string
          is_listed: boolean
          organizer_id: string
          reminders_enabled: boolean
          sale_ends_at: string | null
          sale_starts_at: string | null
          slug: string
          starts_at: string
          status: string
          ticket_design: Json | null
          title: string
          updated_at: string
          venue_address: string | null
          venue_name: string | null
        }
        Insert: {
          cover_image_url?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          ends_at?: string | null
          id?: string
          is_listed?: boolean
          organizer_id: string
          reminders_enabled?: boolean
          sale_ends_at?: string | null
          sale_starts_at?: string | null
          slug: string
          starts_at: string
          status?: string
          ticket_design?: Json | null
          title: string
          updated_at?: string
          venue_address?: string | null
          venue_name?: string | null
        }
        Update: {
          cover_image_url?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          ends_at?: string | null
          id?: string
          is_listed?: boolean
          organizer_id?: string
          reminders_enabled?: boolean
          sale_ends_at?: string | null
          sale_starts_at?: string | null
          slug?: string
          starts_at?: string
          status?: string
          ticket_design?: Json | null
          title?: string
          updated_at?: string
          venue_address?: string | null
          venue_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tkt_events_organizer_id_fkey"
            columns: ["organizer_id"]
            isOneToOne: false
            referencedRelation: "tkt_organizers"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_order_items: {
        Row: {
          created_at: string
          id: string
          order_id: string
          quantity: number
          ticket_type_id: string
          unit_price: number
        }
        Insert: {
          created_at?: string
          id?: string
          order_id: string
          quantity: number
          ticket_type_id: string
          unit_price: number
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: string
          quantity?: number
          ticket_type_id?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "tkt_order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "tkt_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_order_items_ticket_type_id_fkey"
            columns: ["ticket_type_id"]
            isOneToOne: false
            referencedRelation: "tkt_ticket_types"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_orders: {
        Row: {
          access_token: string | null
          buyer_email: string | null
          buyer_id: string | null
          buyer_name: string | null
          cancelled_at: string | null
          confirmed_at: string | null
          created_at: string
          currency: string
          discount_amount: number
          event_id: string
          hold_expires_at: string | null
          id: string
          organizer_amount: number
          payment_method: string | null
          payment_transaction_id: string | null
          platform_fee: number
          platform_fee_percent: number
          promo_code: string | null
          refund_note: string | null
          refunded_at: string | null
          status: string
          total_amount: number
          updated_at: string
        }
        Insert: {
          access_token?: string | null
          buyer_email?: string | null
          buyer_id?: string | null
          buyer_name?: string | null
          cancelled_at?: string | null
          confirmed_at?: string | null
          created_at?: string
          currency?: string
          discount_amount?: number
          event_id: string
          hold_expires_at?: string | null
          id?: string
          organizer_amount?: number
          payment_method?: string | null
          payment_transaction_id?: string | null
          platform_fee?: number
          platform_fee_percent?: number
          promo_code?: string | null
          refund_note?: string | null
          refunded_at?: string | null
          status?: string
          total_amount: number
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          buyer_email?: string | null
          buyer_id?: string | null
          buyer_name?: string | null
          cancelled_at?: string | null
          confirmed_at?: string | null
          created_at?: string
          currency?: string
          discount_amount?: number
          event_id?: string
          hold_expires_at?: string | null
          id?: string
          organizer_amount?: number
          payment_method?: string | null
          payment_transaction_id?: string | null
          platform_fee?: number
          platform_fee_percent?: number
          promo_code?: string | null
          refund_note?: string | null
          refunded_at?: string | null
          status?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_orders_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_organizer_follows: {
        Row: {
          created_at: string
          id: string
          organizer_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          organizer_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          organizer_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_organizer_follows_organizer_id_fkey"
            columns: ["organizer_id"]
            isOneToOne: false
            referencedRelation: "tkt_organizers"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_organizers: {
        Row: {
          banner_url: string | null
          bio: string | null
          contact_phone: string | null
          created_at: string
          display_name: string
          facebook_handle: string | null
          fee_percent: number | null
          id: string
          instagram_handle: string | null
          is_active: boolean
          logo_url: string | null
          tiktok_handle: string | null
          twitter_handle: string | null
          updated_at: string
          user_id: string
          website_url: string | null
        }
        Insert: {
          banner_url?: string | null
          bio?: string | null
          contact_phone?: string | null
          created_at?: string
          display_name: string
          facebook_handle?: string | null
          fee_percent?: number | null
          id?: string
          instagram_handle?: string | null
          is_active?: boolean
          logo_url?: string | null
          tiktok_handle?: string | null
          twitter_handle?: string | null
          updated_at?: string
          user_id: string
          website_url?: string | null
        }
        Update: {
          banner_url?: string | null
          bio?: string | null
          contact_phone?: string | null
          created_at?: string
          display_name?: string
          facebook_handle?: string | null
          fee_percent?: number | null
          id?: string
          instagram_handle?: string | null
          is_active?: boolean
          logo_url?: string | null
          tiktok_handle?: string | null
          twitter_handle?: string | null
          updated_at?: string
          user_id?: string
          website_url?: string | null
        }
        Relationships: []
      }
      tkt_payouts: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          currency: string
          id: string
          note: string | null
          organizer_id: string
          paid_at: string | null
          reference: string | null
          status: string
          updated_at: string
        }
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          note?: string | null
          organizer_id: string
          paid_at?: string | null
          reference?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          note?: string | null
          organizer_id?: string
          paid_at?: string | null
          reference?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_payouts_organizer_id_fkey"
            columns: ["organizer_id"]
            isOneToOne: false
            referencedRelation: "tkt_organizers"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_private_settings: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        Insert: {
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      tkt_promo_codes: {
        Row: {
          archived_at: string | null
          code: string
          created_at: string
          event_id: string
          expires_at: string | null
          id: string
          max_redemptions: number | null
          percent_off: number
          redeemed_count: number
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          code: string
          created_at?: string
          event_id: string
          expires_at?: string | null
          id?: string
          max_redemptions?: number | null
          percent_off: number
          redeemed_count?: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          code?: string
          created_at?: string
          event_id?: string
          expires_at?: string | null
          id?: string
          max_redemptions?: number | null
          percent_off?: number
          redeemed_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_promo_codes_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_service_charges: {
        Row: {
          amount: number
          applied_at: string | null
          created_at: string
          currency: string
          event_id: string
          id: string
          kind: string
          note: string | null
          organizer_id: string
          status: string
          updated_at: string
          waived_at: string | null
        }
        Insert: {
          amount: number
          applied_at?: string | null
          created_at?: string
          currency?: string
          event_id: string
          id?: string
          kind?: string
          note?: string | null
          organizer_id: string
          status?: string
          updated_at?: string
          waived_at?: string | null
        }
        Update: {
          amount?: number
          applied_at?: string | null
          created_at?: string
          currency?: string
          event_id?: string
          id?: string
          kind?: string
          note?: string | null
          organizer_id?: string
          status?: string
          updated_at?: string
          waived_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tkt_service_charges_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_service_charges_organizer_id_fkey"
            columns: ["organizer_id"]
            isOneToOne: false
            referencedRelation: "tkt_organizers"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_ticket_types: {
        Row: {
          archived_at: string | null
          created_at: string
          description: string | null
          event_id: string
          hidden: boolean
          id: string
          max_per_order: number
          name: string
          position: number
          price: number
          price_kind: string
          quantity: number
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          description?: string | null
          event_id: string
          hidden?: boolean
          id?: string
          max_per_order?: number
          name: string
          position?: number
          price: number
          price_kind?: string
          quantity: number
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          description?: string | null
          event_id?: string
          hidden?: boolean
          id?: string
          max_per_order?: number
          name?: string
          position?: number
          price?: number
          price_kind?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_ticket_types_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_tickets: {
        Row: {
          attendee_name: string | null
          buyer_id: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          created_at: string
          event_id: string
          id: string
          order_id: string
          public_id: string
          secret_code: string
          status: string
          ticket_type_id: string
        }
        Insert: {
          attendee_name?: string | null
          buyer_id?: string | null
          checked_in_at?: string | null
          checked_in_by?: string | null
          created_at?: string
          event_id: string
          id?: string
          order_id: string
          public_id: string
          secret_code: string
          status?: string
          ticket_type_id: string
        }
        Update: {
          attendee_name?: string | null
          buyer_id?: string | null
          checked_in_at?: string | null
          checked_in_by?: string | null
          created_at?: string
          event_id?: string
          id?: string
          order_id?: string
          public_id?: string
          secret_code?: string
          status?: string
          ticket_type_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tkt_tickets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_tickets_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "tkt_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tkt_tickets_ticket_type_id_fkey"
            columns: ["ticket_type_id"]
            isOneToOne: false
            referencedRelation: "tkt_ticket_types"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_waitlist: {
        Row: {
          created_at: string
          email: string
          event_id: string
          id: string
          invited_at: string | null
          status: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          email: string
          event_id: string
          id?: string
          invited_at?: string | null
          status?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          event_id?: string
          id?: string
          invited_at?: string | null
          status?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tkt_waitlist_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      public_song_collaborators: {
        Row: {
          accepted: boolean | null
          artist_id: string | null
          created_at: string | null
          credit_name: string | null
          id: string | null
          role: string | null
          song_id: string | null
        }
        Insert: {
          accepted?: boolean | null
          artist_id?: string | null
          created_at?: string | null
          credit_name?: string | null
          id?: string | null
          role?: string | null
          song_id?: string | null
        }
        Update: {
          accepted?: boolean | null
          artist_id?: string | null
          created_at?: string | null
          credit_name?: string | null
          id?: string | null
          role?: string | null
          song_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "song_collaborators_artist_id_fkey"
            columns: ["artist_id"]
            isOneToOne: false
            referencedRelation: "artists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "song_collaborators_song_id_fkey"
            columns: ["song_id"]
            isOneToOne: false
            referencedRelation: "songs"
            referencedColumns: ["id"]
          },
        ]
      }
      tkt_gate_tickets: {
        Row: {
          attendee_name: string | null
          buyer_id: string | null
          checked_in_at: string | null
          event_id: string | null
          id: string | null
          public_id: string | null
          status: string | null
          tier_name: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tkt_tickets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "tkt_events"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      absorbed_royalties_summary: {
        Args: never
        Returns: {
          absorbed_amount: number
          credited_names: string
          song_id: string
          song_title: string
          unclaimed_pct_total: number
        }[]
      }
      decrement_follower_count: {
        Args: { artist_id: string }
        Returns: undefined
      }
      get_artist_available_balance: {
        Args: { artist_uuid: string }
        Returns: number
      }
      get_label_available_balance: {
        Args: { label_uuid: string }
        Returns: number
      }
      increment_follower_count: {
        Args: { artist_id: string }
        Returns: undefined
      }
      increment_play_count: { Args: { _song_id: string }; Returns: undefined }
      tkt_add_door_staff: {
        Args: { p_email: string; p_event_id: string; p_label?: string }
        Returns: Json
      }
      tkt_cancel_order: { Args: { p_order_id: string }; Returns: undefined }
      tkt_check_in: {
        Args: { p_method?: string; p_public_id: string; p_secret_code: string }
        Returns: Json
      }
      tkt_confirm_order: { Args: { p_order_id: string }; Returns: undefined }
      tkt_create_order: {
        Args: {
          p_access_token?: string
          p_buyer_email?: string
          p_buyer_name?: string
          p_event_id: string
          p_items: Json
          p_platform_fee_percent?: number
          p_promo_code?: string
        }
        Returns: string
      }
      tkt_create_payout: {
        Args: { p_amount: number; p_note?: string; p_organizer_id: string }
        Returns: string
      }
      tkt_event_is_free: { Args: { p_event_id: string }; Returns: boolean }
      tkt_is_admin: { Args: never; Returns: boolean }
      tkt_organizer_balance: {
        Args: { p_organizer_id: string }
        Returns: number
      }
      tkt_refund_order: {
        Args: { p_note?: string; p_order_id: string }
        Returns: undefined
      }
      tkt_remove_door_staff: {
        Args: { p_assignment_id: string }
        Returns: Json
      }
      tkt_send_event_reminders: { Args: never; Returns: undefined }
      tkt_settle_payout: {
        Args: { p_payout_id: string; p_reference?: string }
        Returns: undefined
      }
      tkt_staff_check_in: {
        Args: { p_method?: string; p_ticket_id: string }
        Returns: Json
      }
      tkt_sync_free_event_charge: {
        Args: { p_event_id: string }
        Returns: undefined
      }
      tkt_tickets_remaining: {
        Args: { tt: Database["public"]["Tables"]["tkt_ticket_types"]["Row"] }
        Returns: number
      }
      tkt_track_event_view: { Args: { p_event_id: string }; Returns: undefined }
    }
    Enums: {
      app_role: "admin" | "artist" | "user" | "superadmin" | "label"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "artist", "user", "superadmin", "label"],
    },
  },
} as const
