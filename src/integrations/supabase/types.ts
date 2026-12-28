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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      admin_audit_log: {
        Row: {
          action: string
          after_state: Json | null
          before_state: Json | null
          created_at: string
          id: string
          ip_address: string | null
          performed_by: string
          performed_by_email: string
          target_org_id: string | null
          target_user_id: string | null
        }
        Insert: {
          action: string
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string
          id?: string
          ip_address?: string | null
          performed_by: string
          performed_by_email: string
          target_org_id?: string | null
          target_user_id?: string | null
        }
        Update: {
          action?: string
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string
          id?: string
          ip_address?: string | null
          performed_by?: string
          performed_by_email?: string
          target_org_id?: string | null
          target_user_id?: string | null
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      invoice_correction_requests: {
        Row: {
          id: string
          org_id: string
          invoice_id: string
          invoice_number: string
          abort_id: string | null
          job_id: string | null
          reason: string
          revised_fee: number | null
          expected_fee: number | null
          requested_by: string
          created_at: string
          status: string
          closed_at: string | null
          closed_by: string | null
        }
        Insert: never
        Update: never
        Relationships: []
      }
      attention_acknowledgements: {
        Row: {
          acknowledged_by: string
          created_at: string
          exception_id: string
          id: string
          job_id: string | null
          org_id: string | null
          note: string | null
          snoozed_until: string | null
        }
        Insert: {
          acknowledged_by: string
          created_at?: string
          exception_id: string
          id?: string
          job_id?: string | null
          org_id?: string | null
          note?: string | null
          snoozed_until?: string | null
        }
        Update: {
          acknowledged_by?: string
          created_at?: string
          exception_id?: string
          id?: string
          job_id?: string | null
          org_id?: string | null
          note?: string | null
          snoozed_until?: string | null
        }
        Relationships: []
      }
      client_logs: {
        Row: {
          context: Json | null
          created_at: string
          event: string
          id: string
          job_id: string | null
          message: string | null
          severity: string
          user_id: string | null
        }
        Insert: {
          context?: Json | null
          created_at?: string
          event: string
          id?: string
          job_id?: string | null
          message?: string | null
          severity?: string
          user_id?: string | null
        }
        Update: {
          context?: Json | null
          created_at?: string
          event?: string
          id?: string
          job_id?: string | null
          message?: string | null
          severity?: string
          user_id?: string | null
        }
        Relationships: []
      }
      client_rate_cards: {
        Row: {
          agreed_price: number | null
          client_id: string
          created_at: string
          created_by: string | null
          minimum_charge: number | null
          org_id: string
          rate_card_active: boolean
          rate_card_notes: string | null
          rate_per_mile: number | null
          updated_at: string
          updated_by: string | null
          waiting_rate_per_hour: number | null
        }
        Insert: {
          agreed_price?: number | null
          client_id: string
          created_at?: string
          created_by?: string | null
          minimum_charge?: number | null
          org_id: string
          rate_card_active?: boolean
          rate_card_notes?: string | null
          rate_per_mile?: number | null
          updated_at?: string
          updated_by?: string | null
          waiting_rate_per_hour?: number | null
        }
        Update: {
          agreed_price?: number | null
          client_id?: string
          created_at?: string
          created_by?: string | null
          minimum_charge?: number | null
          org_id?: string
          rate_card_active?: boolean
          rate_card_notes?: string | null
          rate_per_mile?: number | null
          updated_at?: string
          updated_by?: string | null
          waiting_rate_per_hour?: number | null
        }
        Relationships: []
      }
      clients: {
        Row: {
          account_status: string
          address: string | null
          billing_address: string | null
          billing_email: string | null
          client_type: string | null
          company: string | null
          company_number: string | null
          contact_email: string | null
          contact_mobile: string | null
          contact_name: string | null
          created_at: string
          credit_limit: number | null
          email: string | null
          fuel_policy: string
          handover_requirements: string | null
          id: string
          is_active: boolean
          main_phone: string | null
          minimum_charge: number | null
          name: string
          notes: string | null
          opening_hours: string | null
          org_id: string
          payment_terms: string | null
          phone: string | null
          po_required: boolean
          rate_type: string | null
          rate_value: number | null
          signature_required: boolean
          status_emails_enabled: boolean
          trading_name: string | null
          updated_at: string
          vat_number: string | null
          website: string | null
        }
        Insert: {
          account_status?: string
          address?: string | null
          billing_address?: string | null
          billing_email?: string | null
          client_type?: string | null
          company?: string | null
          company_number?: string | null
          contact_email?: string | null
          contact_mobile?: string | null
          contact_name?: string | null
          created_at?: string
          credit_limit?: number | null
          email?: string | null
          fuel_policy?: string
          handover_requirements?: string | null
          id?: string
          is_active?: boolean
          main_phone?: string | null
          minimum_charge?: number | null
          name: string
          notes?: string | null
          opening_hours?: string | null
          org_id: string
          payment_terms?: string | null
          phone?: string | null
          po_required?: boolean
          rate_type?: string | null
          rate_value?: number | null
          signature_required?: boolean
          status_emails_enabled?: boolean
          trading_name?: string | null
          updated_at?: string
          vat_number?: string | null
          website?: string | null
        }
        Update: {
          account_status?: string
          address?: string | null
          billing_address?: string | null
          billing_email?: string | null
          client_type?: string | null
          company?: string | null
          company_number?: string | null
          contact_email?: string | null
          contact_mobile?: string | null
          contact_name?: string | null
          created_at?: string
          credit_limit?: number | null
          email?: string | null
          fuel_policy?: string
          handover_requirements?: string | null
          id?: string
          is_active?: boolean
          main_phone?: string | null
          minimum_charge?: number | null
          name?: string
          notes?: string | null
          opening_hours?: string | null
          org_id?: string
          payment_terms?: string | null
          phone?: string | null
          po_required?: boolean
          rate_type?: string | null
          rate_value?: number | null
          signature_required?: boolean
          status_emails_enabled?: boolean
          trading_name?: string | null
          updated_at?: string
          vat_number?: string | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clients_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_checks: {
        Row: {
          check_type: string
          created_at: string
          due_date: string | null
          id: string
          notes: string | null
          org_id: string
          related_id: string
          related_type: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
        }
        Insert: {
          check_type: string
          created_at?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          org_id: string
          related_id: string
          related_type: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          check_type?: string
          created_at?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          org_id?: string
          related_id?: string
          related_type?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      customer_notifications: {
        Row: {
          attempts: number
          claimed_at: string | null
          client_id: string
          created_at: string
          event: string
          id: string
          job_id: string
          last_error: string | null
          org_id: string
          provider_ids: string[]
          recipients: string[]
          sent_at: string | null
          skip_reason: string | null
          status: string
        }
        Insert: {
          attempts?: number
          claimed_at?: string | null
          client_id: string
          created_at?: string
          event: string
          id?: string
          job_id: string
          last_error?: string | null
          org_id: string
          provider_ids?: string[]
          recipients?: string[]
          sent_at?: string | null
          skip_reason?: string | null
          status?: string
        }
        Update: {
          attempts?: number
          claimed_at?: string | null
          client_id?: string
          created_at?: string
          event?: string
          id?: string
          job_id?: string
          last_error?: string | null
          org_id?: string
          provider_ids?: string[]
          recipients?: string[]
          sent_at?: string | null
          skip_reason?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_notifications_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_notifications_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_notifications_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      damage_items: {
        Row: {
          archived_at: string | null
          area: string | null
          body_type: string | null
          created_at: string
          damage_types: string[] | null
          diagram_version: string | null
          id: string
          inspection_id: string
          item: string | null
          location: string | null
          notes: string | null
          org_id: string
          panel_id: string | null
          panel_position: Json | null
          photo_url: string | null
          run_id: string | null
          severity: string | null
          submission_index: number | null
          submission_session_id: string | null
          view_id: string | null
          x: number | null
          y: number | null
        }
        Insert: {
          archived_at?: string | null
          area?: string | null
          body_type?: string | null
          created_at?: string
          damage_types?: string[] | null
          diagram_version?: string | null
          id?: string
          inspection_id: string
          item?: string | null
          location?: string | null
          notes?: string | null
          org_id: string
          panel_id?: string | null
          panel_position?: Json | null
          photo_url?: string | null
          run_id?: string | null
          severity?: string | null
          submission_index?: number | null
          submission_session_id?: string | null
          view_id?: string | null
          x?: number | null
          y?: number | null
        }
        Update: {
          archived_at?: string | null
          area?: string | null
          body_type?: string | null
          created_at?: string
          damage_types?: string[] | null
          diagram_version?: string | null
          id?: string
          inspection_id?: string
          item?: string | null
          location?: string | null
          notes?: string | null
          org_id?: string
          panel_id?: string | null
          panel_position?: Json | null
          photo_url?: string | null
          run_id?: string | null
          severity?: string | null
          submission_index?: number | null
          submission_session_id?: string | null
          view_id?: string | null
          x?: number | null
          y?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "damage_items_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "damage_items_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_digital_credentials: {
        Row: {
          id: string
          user_id: string
          org_id: string | null
          serial_number: number
          credential_version: number
          status: string
          photo_path: string | null
          issued_at: string
          revoked_at: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          org_id?: string | null
          serial_number?: number
          credential_version?: number
          status?: string
          photo_path?: string | null
          issued_at?: string
          revoked_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          org_id?: string | null
          serial_number?: number
          credential_version?: number
          status?: string
          photo_path?: string | null
          issued_at?: string
          revoked_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_digital_credentials_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
          {
            foreignKeyName: "driver_digital_credentials_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_digital_credential_events: {
        Row: {
          id: number
          credential_id: string
          actor_user_id: string | null
          event_type: string
          credential_version: number
          details: Json
          created_at: string
        }
        Insert: {
          id?: number
          credential_id: string
          actor_user_id?: string | null
          event_type: string
          credential_version: number
          details?: Json
          created_at?: string
        }
        Update: {
          id?: number
          credential_id?: string
          actor_user_id?: string | null
          event_type?: string
          credential_version?: number
          details?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_digital_credential_events_credential_id_fkey"
            columns: ["credential_id"]
            isOneToOne: false
            referencedRelation: "driver_digital_credentials"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_onboarding: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          employment_type: string | null
          full_name: string
          headshot_url: string | null
          id: string
          licence_back_url: string | null
          licence_expiry: string | null
          licence_front_url: string | null
          linked_user_id: string | null
          notes: string | null
          org_id: string
          phone: string | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          trade_plate_number: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          employment_type?: string | null
          full_name: string
          headshot_url?: string | null
          id?: string
          licence_back_url?: string | null
          licence_expiry?: string | null
          licence_front_url?: string | null
          linked_user_id?: string | null
          notes?: string | null
          org_id: string
          phone?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          trade_plate_number?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          employment_type?: string | null
          full_name?: string
          headshot_url?: string | null
          id?: string
          licence_back_url?: string | null
          licence_expiry?: string | null
          licence_front_url?: string | null
          linked_user_id?: string | null
          notes?: string | null
          org_id?: string
          phone?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          trade_plate_number?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_onboarding_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_profiles: {
        Row: {
          address_line1: string | null
          address_line2: string | null
          archive_reason: string | null
          archived_at: string | null
          archived_by: string | null
          automatic_capable: boolean
          availability_notes: string | null
          bank_captured: boolean
          city: string | null
          created_at: string
          date_joined: string | null
          date_of_birth: string | null
          display_name: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          employment_type: string | null
          endorsements: string | null
          ev_capable: boolean
          full_name: string
          home_postcode: string | null
          id: string
          is_active: boolean
          licence_categories: string[] | null
          licence_expiry: string | null
          licence_number: string | null
          manual_capable: boolean
          max_daily_distance: number | null
          notes: string | null
          org_id: string
          pay_basis: string | null
          pay_rate: number | null
          payout_terms: string | null
          phone: string | null
          postcode: string | null
          preferred_regions: string[] | null
          prestige_approved: boolean
          restore_note: string | null
          restored_at: string | null
          restored_by: string | null
          right_to_work: string | null
          start_date: string | null
          trade_plate_number: string | null
          unavailable_regions: string[] | null
          updated_at: string
          user_id: string
        }
        Insert: {
          address_line1?: string | null
          address_line2?: string | null
          archive_reason?: string | null
          archived_at?: string | null
          archived_by?: string | null
          automatic_capable?: boolean
          availability_notes?: string | null
          bank_captured?: boolean
          city?: string | null
          created_at?: string
          date_joined?: string | null
          date_of_birth?: string | null
          display_name?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          employment_type?: string | null
          endorsements?: string | null
          ev_capable?: boolean
          full_name?: string
          home_postcode?: string | null
          id?: string
          is_active?: boolean
          licence_categories?: string[] | null
          licence_expiry?: string | null
          licence_number?: string | null
          manual_capable?: boolean
          max_daily_distance?: number | null
          notes?: string | null
          org_id: string
          pay_basis?: string | null
          pay_rate?: number | null
          payout_terms?: string | null
          phone?: string | null
          postcode?: string | null
          preferred_regions?: string[] | null
          prestige_approved?: boolean
          restore_note?: string | null
          restored_at?: string | null
          restored_by?: string | null
          right_to_work?: string | null
          start_date?: string | null
          trade_plate_number?: string | null
          unavailable_regions?: string[] | null
          updated_at?: string
          user_id: string
        }
        Update: {
          address_line1?: string | null
          address_line2?: string | null
          archive_reason?: string | null
          archived_at?: string | null
          archived_by?: string | null
          automatic_capable?: boolean
          availability_notes?: string | null
          bank_captured?: boolean
          city?: string | null
          created_at?: string
          date_joined?: string | null
          date_of_birth?: string | null
          display_name?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          employment_type?: string | null
          endorsements?: string | null
          ev_capable?: boolean
          full_name?: string
          home_postcode?: string | null
          id?: string
          is_active?: boolean
          licence_categories?: string[] | null
          licence_expiry?: string | null
          licence_number?: string | null
          manual_capable?: boolean
          max_daily_distance?: number | null
          notes?: string | null
          org_id?: string
          pay_basis?: string | null
          pay_rate?: number | null
          payout_terms?: string | null
          phone?: string | null
          postcode?: string | null
          preferred_regions?: string[] | null
          prestige_approved?: boolean
          restore_note?: string | null
          restored_at?: string | null
          restored_by?: string | null
          right_to_work?: string | null
          start_date?: string | null
          trade_plate_number?: string | null
          unavailable_regions?: string[] | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "driver_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "driver_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "driver_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
        ]
      }
      evidence_items: {
        Row: {
          archived_at: string | null
          captured_at: string
          captured_by: string | null
          category: string
          created_at: string
          damage_item_id: string | null
          evidence_type: string
          file_size: number | null
          hash: string | null
          height: number | null
          id: string
          inspection_id: string | null
          job_id: string
          metadata: Json
          mime_type: string | null
          org_id: string
          original_filename: string | null
          review_status: string
          run_id: string | null
          stage: string
          storage_bucket: string
          storage_path: string
          thumbnail_path: string | null
          updated_at: string
          width: number | null
        }
        Insert: {
          archived_at?: string | null
          captured_at: string
          captured_by?: string | null
          category: string
          created_at?: string
          damage_item_id?: string | null
          evidence_type?: string
          file_size?: number | null
          hash?: string | null
          height?: number | null
          id?: string
          inspection_id?: string | null
          job_id: string
          metadata?: Json
          mime_type?: string | null
          org_id: string
          original_filename?: string | null
          review_status?: string
          run_id?: string | null
          stage: string
          storage_bucket?: string
          storage_path: string
          thumbnail_path?: string | null
          updated_at?: string
          width?: number | null
        }
        Update: {
          archived_at?: string | null
          captured_at?: string
          captured_by?: string | null
          category?: string
          created_at?: string
          damage_item_id?: string | null
          evidence_type?: string
          file_size?: number | null
          hash?: string | null
          height?: number | null
          id?: string
          inspection_id?: string | null
          job_id?: string
          metadata?: Json
          mime_type?: string | null
          org_id?: string
          original_filename?: string | null
          review_status?: string
          run_id?: string | null
          stage?: string
          storage_bucket?: string
          storage_path?: string
          thumbnail_path?: string | null
          updated_at?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "evidence_items_damage_item_id_fkey"
            columns: ["damage_item_id"]
            isOneToOne: false
            referencedRelation: "damage_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_items_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_items_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "evidence_items_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_receipts: {
        Row: {
          backend: string
          backend_ref: string | null
          created_at: string
          expense_id: string
          id: string
          thumbnail_url: string | null
          url: string
        }
        Insert: {
          backend?: string
          backend_ref?: string | null
          created_at?: string
          expense_id: string
          id?: string
          thumbnail_url?: string | null
          url: string
        }
        Update: {
          backend?: string
          backend_ref?: string | null
          created_at?: string
          expense_id?: string
          id?: string
          thumbnail_url?: string | null
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_receipts_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          funded_by: string
          amount: number
          billable_on_pod: boolean
          category: string
          created_at: string
          currency: string
          date: string
          driver_id: string | null
          id: string
          is_hidden: boolean
          is_test: boolean
          job_id: string
          label: string | null
          notes: string | null
          org_id: string
          supplier: string | null
          time: string | null
          updated_at: string
          upload_status: string
          vat_amount: number | null
        }
        Insert: {
          funded_by?: string
          amount: number
          billable_on_pod?: boolean
          category: string
          created_at?: string
          currency?: string
          date?: string
          driver_id?: string | null
          id?: string
          is_hidden?: boolean
          is_test?: boolean
          job_id: string
          label?: string | null
          notes?: string | null
          org_id: string
          supplier?: string | null
          time?: string | null
          updated_at?: string
          upload_status?: string
          vat_amount?: number | null
        }
        Update: {
          funded_by?: string
          amount?: number
          billable_on_pod?: boolean
          category?: string
          created_at?: string
          currency?: string
          date?: string
          driver_id?: string | null
          id?: string
          is_hidden?: boolean
          is_test?: boolean
          job_id?: string
          label?: string | null
          notes?: string | null
          org_id?: string
          supplier?: string | null
          time?: string | null
          updated_at?: string
          upload_status?: string
          vat_amount?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "expenses_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      inspections: {
        Row: {
          aerial: string | null
          alloys_damaged: string | null
          alloys_or_trims: string | null
          archived_at: string | null
          created_at: string
          customer_name: string | null
          customer_paperwork: string | null
          customer_signature_url: string | null
          damage_declaration: string | null
          driver_signature_url: string | null
          ev_charging_cables: string | null
          fuel_level_percent: number | null
          handbook: string | null
          has_damage: boolean
          id: string
          inspected_at: string | null
          inspected_by_name: string | null
          job_id: string
          light_condition: string | null
          locking_wheel_nut: string | null
          mot: string | null
          notes: string | null
          number_of_keys: string | null
          odometer: number | null
          oil_level_status: string | null
          org_id: string
          parcel_shelf: string | null
          run_id: string | null
          sat_nav_working: string | null
          service_book: string | null
          spare_wheel_status: string | null
          submission_session_id: string | null
          tool_kit: string | null
          type: string
          tyre_inflation_kit: string | null
          updated_at: string
          v5: string | null
          vehicle_condition: string | null
          water_level_status: string | null
          wheel_trims_damaged: string | null
        }
        Insert: {
          aerial?: string | null
          alloys_damaged?: string | null
          alloys_or_trims?: string | null
          archived_at?: string | null
          created_at?: string
          customer_name?: string | null
          customer_paperwork?: string | null
          customer_signature_url?: string | null
          damage_declaration?: string | null
          driver_signature_url?: string | null
          ev_charging_cables?: string | null
          fuel_level_percent?: number | null
          handbook?: string | null
          has_damage?: boolean
          id?: string
          inspected_at?: string | null
          inspected_by_name?: string | null
          job_id: string
          light_condition?: string | null
          locking_wheel_nut?: string | null
          mot?: string | null
          notes?: string | null
          number_of_keys?: string | null
          odometer?: number | null
          oil_level_status?: string | null
          org_id: string
          parcel_shelf?: string | null
          run_id?: string | null
          sat_nav_working?: string | null
          service_book?: string | null
          spare_wheel_status?: string | null
          submission_session_id?: string | null
          tool_kit?: string | null
          type: string
          tyre_inflation_kit?: string | null
          updated_at?: string
          v5?: string | null
          vehicle_condition?: string | null
          water_level_status?: string | null
          wheel_trims_damaged?: string | null
        }
        Update: {
          aerial?: string | null
          alloys_damaged?: string | null
          alloys_or_trims?: string | null
          archived_at?: string | null
          created_at?: string
          customer_name?: string | null
          customer_paperwork?: string | null
          customer_signature_url?: string | null
          damage_declaration?: string | null
          driver_signature_url?: string | null
          ev_charging_cables?: string | null
          fuel_level_percent?: number | null
          handbook?: string | null
          has_damage?: boolean
          id?: string
          inspected_at?: string | null
          inspected_by_name?: string | null
          job_id?: string
          light_condition?: string | null
          locking_wheel_nut?: string | null
          mot?: string | null
          notes?: string | null
          number_of_keys?: string | null
          odometer?: number | null
          oil_level_status?: string | null
          org_id?: string
          parcel_shelf?: string | null
          run_id?: string | null
          sat_nav_working?: string | null
          service_book?: string | null
          spare_wheel_status?: string | null
          submission_session_id?: string | null
          tool_kit?: string | null
          type?: string
          tyre_inflation_kit?: string | null
          updated_at?: string
          v5?: string | null
          vehicle_condition?: string | null
          water_level_status?: string | null
          wheel_trims_damaged?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inspections_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inspections_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_expenses: {
        Row: {
          amount_charged: number
          amount_gross: number
          amount_vat: number
          category: string
          created_at: string
          expense_date: string
          expense_id: string | null
          id: string
          invoice_id: string
          job_id: string | null
          ref: string
          sort_order: number
          supplier: string | null
          voided: boolean
        }
        Insert: {
          amount_charged: number
          amount_gross: number
          amount_vat?: number
          category: string
          created_at?: string
          expense_date: string
          expense_id?: string | null
          id?: string
          invoice_id: string
          job_id?: string | null
          ref: string
          sort_order?: number
          supplier?: string | null
          voided?: boolean
        }
        Update: {
          amount_charged?: number
          amount_gross?: number
          amount_vat?: number
          category?: string
          created_at?: string
          expense_date?: string
          expense_id?: string | null
          id?: string
          invoice_id?: string
          job_id?: string | null
          ref?: string
          sort_order?: number
          supplier?: string | null
          voided?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "invoice_expenses_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_expenses_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_expenses_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_items: {
        Row: {
          amount: number
          created_at: string
          description: string
          id: string
          invoice_id: string
          job_id: string | null
          quantity: number
          sort_order: number
          unit_price: number
          voided: boolean
        }
        Insert: {
          amount?: number
          created_at?: string
          description?: string
          id?: string
          invoice_id: string
          job_id?: string | null
          quantity?: number
          sort_order?: number
          unit_price?: number
          voided?: boolean
        }
        Update: {
          amount?: number
          created_at?: string
          description?: string
          id?: string
          invoice_id?: string
          job_id?: string | null
          quantity?: number
          sort_order?: number
          unit_price?: number
          voided?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_number_counters: {
        Row: {
          last_credit_seq: number
          last_seq: number
          org_id: string
        }
        Insert: {
          last_credit_seq?: number
          last_seq?: number
          org_id: string
        }
        Update: {
          last_credit_seq?: number
          last_seq?: number
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_number_counters_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: true
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          client_address: string | null
          client_company: string | null
          client_email: string | null
          client_id: string | null
          client_name: string
          client_ref: string | null
          created_at: string
          credits_invoice_id: string | null
          document_type: string
          due_date: string | null
          expenses_total: number
          id: string
          invoice_number: string
          is_test: boolean
          issue_date: string
          job_id: string | null
          line_items: Json
          notes: string | null
          org_id: string
          paid_at: string | null
          payment_method: string | null
          payment_reference: string | null
          payment_terms: string | null
          pdf_url: string | null
          sent_at: string | null
          status: string
          subtotal: number
          total: number
          updated_at: string
          vat_amount: number | null
          vat_rate: number | null
          vat_registered: boolean | null
        }
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          client_address?: string | null
          client_company?: string | null
          client_email?: string | null
          client_id?: string | null
          client_name: string
          client_ref?: string | null
          created_at?: string
          credits_invoice_id?: string | null
          document_type?: string
          due_date?: string | null
          expenses_total?: number
          id?: string
          invoice_number: string
          is_test?: boolean
          issue_date?: string
          job_id?: string | null
          line_items?: Json
          notes?: string | null
          org_id: string
          paid_at?: string | null
          payment_method?: string | null
          payment_reference?: string | null
          payment_terms?: string | null
          pdf_url?: string | null
          sent_at?: string | null
          status?: string
          subtotal?: number
          total?: number
          updated_at?: string
          vat_amount?: number | null
          vat_rate?: number | null
          vat_registered?: boolean | null
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          client_address?: string | null
          client_company?: string | null
          client_email?: string | null
          client_id?: string | null
          client_name?: string
          client_ref?: string | null
          created_at?: string
          credits_invoice_id?: string | null
          document_type?: string
          due_date?: string | null
          expenses_total?: number
          id?: string
          invoice_number?: string
          is_test?: boolean
          issue_date?: string
          job_id?: string | null
          line_items?: Json
          notes?: string | null
          org_id?: string
          paid_at?: string | null
          payment_method?: string | null
          payment_reference?: string | null
          payment_terms?: string | null
          pdf_url?: string | null
          sent_at?: string | null
          status?: string
          subtotal?: number
          total?: number
          updated_at?: string
          vat_amount?: number | null
          vat_rate?: number | null
          vat_registered?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_credits_invoice_id_fkey"
            columns: ["credits_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_abort_events: {
        Row: {
          abort_id: string | null
          action: string
          actor_id: string | null
          amount: number | null
          created_at: string
          finance_status: string | null
          id: string
          job_id: string
          note: string | null
          org_id: string
          request_id: string | null
        }
        Insert: {
          abort_id?: string | null
          action: string
          actor_id?: string | null
          amount?: number | null
          created_at?: string
          finance_status?: string | null
          id?: string
          job_id: string
          note?: string | null
          org_id: string
          request_id?: string | null
        }
        Update: {
          abort_id?: string | null
          action?: string
          actor_id?: string | null
          amount?: number | null
          created_at?: string
          finance_status?: string | null
          id?: string
          job_id?: string
          note?: string | null
          org_id?: string
          request_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_abort_events_abort_id_fkey"
            columns: ["abort_id"]
            isOneToOne: false
            referencedRelation: "job_aborts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_events_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "job_abort_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      job_abort_requests: {
        Row: {
          abort_id: string | null
          driver_id: string
          id: string
          job_id: string
          org_id: string
          requested_at: string
          requested_by: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          run_id: string | null
          status: string
        }
        Insert: {
          abort_id?: string | null
          driver_id: string
          id?: string
          job_id: string
          org_id: string
          requested_at?: string
          requested_by: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          run_id?: string | null
          status?: string
        }
        Update: {
          abort_id?: string | null
          driver_id?: string
          id?: string
          job_id?: string
          org_id?: string
          requested_at?: string
          requested_by?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          run_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_abort_requests_abort_id_fkey"
            columns: ["abort_id"]
            isOneToOne: false
            referencedRelation: "job_aborts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_requests_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_abort_invoice_corrections: {
        Row: {
          id: string
          org_id: string
          job_id: string
          abort_id: string
          original_invoice_id: string
          credit_note_id: string | null
          replacement_invoice_id: string | null
          original_invoice_number: string
          previous_fee: number
          revised_fee: number
          other_jobs_on_invoice: number
          original_was_paid: boolean
          reason: string
          client_confirmed_by: string
          created_at: string
        }
        Insert: {
          id?: string
          org_id: string
          job_id: string
          abort_id: string
          original_invoice_id: string
          credit_note_id?: string | null
          replacement_invoice_id?: string | null
          original_invoice_number: string
          previous_fee: number
          revised_fee: number
          other_jobs_on_invoice?: number
          original_was_paid?: boolean
          reason: string
          client_confirmed_by: string
          created_at?: string
        }
        Update: {
          id?: string
          org_id?: string
          job_id?: string
          abort_id?: string
          original_invoice_id?: string
          credit_note_id?: string | null
          replacement_invoice_id?: string | null
          original_invoice_number?: string
          previous_fee?: number
          revised_fee?: number
          other_jobs_on_invoice?: number
          original_was_paid?: boolean
          reason?: string
          client_confirmed_by?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_abort_invoice_corrections_abort_id_fkey"
            columns: ["abort_id"]
            isOneToOne: false
            referencedRelation: "job_aborts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_invoice_corrections_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_invoice_corrections_original_invoice_id_fkey"
            columns: ["original_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_invoice_corrections_credit_note_id_fkey"
            columns: ["credit_note_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_invoice_corrections_replacement_invoice_id_fkey"
            columns: ["replacement_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_abort_invoice_corrections_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          }
        ]
      }
      job_aborts: {
        Row: {
          client_fee_confirmed_at: string | null
          client_fee_confirmed_by: string | null
          client_fee_confirmed_amount: number | null
          agreed_price: number | null
          approved_amount: number | null
          confirmed_at: string
          confirmed_by: string
          contact_name: string | null
          created_at: string
          customer_notified_at: string | null
          customer_notified_by: string | null
          driver_id: string | null
          last_amended_at: string | null
          last_amended_by: string | null
          last_amendment_reason: string | null
          finance_status: string
          from_status: string
          id: string
          job_id: string
          no_name_exception: boolean
          org_id: string
          proposed_amount: number | null
          reopened_at: string | null
          reopened_by: string | null
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          run_id: string | null
        }
        Insert: {
          client_fee_confirmed_at?: string | null
          client_fee_confirmed_by?: string | null
          client_fee_confirmed_amount?: number | null
          agreed_price?: number | null
          approved_amount?: number | null
          confirmed_at?: string
          confirmed_by: string
          contact_name?: string | null
          created_at?: string
          customer_notified_at?: string | null
          customer_notified_by?: string | null
          driver_id?: string | null
          last_amended_at?: string | null
          last_amended_by?: string | null
          last_amendment_reason?: string | null
          finance_status?: string
          from_status: string
          id?: string
          job_id: string
          no_name_exception?: boolean
          org_id: string
          proposed_amount?: number | null
          reopened_at?: string | null
          reopened_by?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string | null
        }
        Update: {
          client_fee_confirmed_at?: string | null
          client_fee_confirmed_by?: string | null
          client_fee_confirmed_amount?: number | null
          agreed_price?: number | null
          approved_amount?: number | null
          confirmed_at?: string
          confirmed_by?: string
          contact_name?: string | null
          created_at?: string
          customer_notified_at?: string | null
          customer_notified_by?: string | null
          driver_id?: string | null
          last_amended_at?: string | null
          last_amended_by?: string | null
          last_amendment_reason?: string | null
          finance_status?: string
          from_status?: string
          id?: string
          job_id?: string
          no_name_exception?: boolean
          org_id?: string
          proposed_amount?: number | null
          reopened_at?: string | null
          reopened_by?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_aborts_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_aborts_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_activity_log: {
        Row: {
          action: string
          created_at: string
          from_status: string | null
          id: string
          job_id: string
          notes: string | null
          org_id: string
          to_status: string | null
        }
        Insert: {
          action: string
          created_at?: string
          from_status?: string | null
          id?: string
          job_id: string
          notes?: string | null
          org_id: string
          to_status?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          from_status?: string | null
          id?: string
          job_id?: string
          notes?: string | null
          org_id?: string
          to_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_activity_log_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_activity_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      job_deviation_log: {
        Row: {
          created_at: string
          driver_id: string | null
          id: string
          job_id: string
          notes: string | null
          org_id: string
          reason: string
          recommended_job_id: string | null
        }
        Insert: {
          created_at?: string
          driver_id?: string | null
          id?: string
          job_id: string
          notes?: string | null
          org_id: string
          reason: string
          recommended_job_id?: string | null
        }
        Update: {
          created_at?: string
          driver_id?: string | null
          id?: string
          job_id?: string
          notes?: string | null
          org_id?: string
          reason?: string
          recommended_job_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_deviation_log_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_deviation_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_deviation_log_recommended_job_id_fkey"
            columns: ["recommended_job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_pricing: {
        Row: {
          admin_rate: number | null
          caz_ulez_cost: number | null
          created_at: string
          job_id: string
          org_id: string
          pricing_metadata: Json | null
          pricing_suggestion_used_at: string | null
          pricing_suggestion_used_by: string | null
          rate_per_mile: number | null
          total_price: number | null
          updated_at: string
        }
        Insert: {
          admin_rate?: number | null
          caz_ulez_cost?: number | null
          created_at?: string
          job_id: string
          org_id: string
          pricing_metadata?: Json | null
          pricing_suggestion_used_at?: string | null
          pricing_suggestion_used_by?: string | null
          rate_per_mile?: number | null
          total_price?: number | null
          updated_at?: string
        }
        Update: {
          admin_rate?: number | null
          caz_ulez_cost?: number | null
          created_at?: string
          job_id?: string
          org_id?: string
          pricing_metadata?: Json | null
          pricing_suggestion_used_at?: string | null
          pricing_suggestion_used_by?: string | null
          rate_per_mile?: number | null
          total_price?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_pricing_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_status_overrides: {
        Row: {
          actor_id: string
          created_at: string
          from_status: string
          id: string
          job_id: string
          org_id: string
          prev_completed_at: string | null
          reason: string
          to_status: string
        }
        Insert: {
          actor_id: string
          created_at?: string
          from_status: string
          id?: string
          job_id: string
          org_id: string
          prev_completed_at?: string | null
          reason: string
          to_status: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          from_status?: string
          id?: string
          job_id?: string
          org_id?: string
          prev_completed_at?: string | null
          reason?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_status_overrides_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          cancellation_reason: string | null
          catalogue_image_path: string | null
          caz_ulez_flag: string | null
          client_company: string | null
          client_email: string | null
          client_id: string | null
          client_name: string | null
          client_notes: string | null
          client_phone: string | null
          completed_at: string | null
          created_at: string
          current_run_id: string
          delivery_access_notes: string | null
          delivery_address_line1: string
          delivery_address_line2: string | null
          delivery_city: string
          delivery_company: string | null
          delivery_contact_email: string | null
          delivery_contact_name: string
          delivery_contact_phone: string
          delivery_notes: string | null
          delivery_postcode: string
          delivery_time_from: string | null
          delivery_time_to: string | null
          distance_miles: number | null
          driver_external_id: string | null
          driver_id: string | null
          driver_name: string | null
          earliest_delivery_date: string | null
          external_job_number: string | null
          has_delivery_inspection: boolean
          has_pickup_inspection: boolean
          id: string
          is_hidden: boolean
          is_test: boolean
          job_date: string | null
          job_notes: string | null
          job_source: string | null
          job_type: string | null
          maps_validated: boolean
          notify_customer_on_arrival: boolean
          notify_customer_on_complete: boolean
          notify_customer_on_start: boolean
          org_id: string
          other_expenses: number | null
          pickup_access_notes: string | null
          pickup_address_line1: string
          pickup_address_line2: string | null
          pickup_city: string
          pickup_company: string | null
          pickup_contact_email: string | null
          pickup_contact_name: string
          pickup_contact_phone: string
          pickup_notes: string | null
          pickup_postcode: string
          pickup_time_from: string | null
          pickup_time_to: string | null
          pod_pdf_url: string | null
          priority: string | null
          promise_by_time: string | null
          rebooked_from_job_id: string | null
          route_distance_miles: number | null
          route_eta_minutes: number | null
          route_order: number | null
          sheet_job_id: string | null
          sheet_row_index: number | null
          sort_order: number | null
          status: string
          sync_to_map: boolean | null
          updated_at: string
          vehicle_colour: string
          vehicle_fuel_type: string | null
          vehicle_make: string
          vehicle_model: string
          vehicle_reg: string
          vehicle_type: string | null
          vehicle_year: string | null
        }
        Insert: {
          cancellation_reason?: string | null
          catalogue_image_path?: string | null
          caz_ulez_flag?: string | null
          client_company?: string | null
          client_email?: string | null
          client_id?: string | null
          client_name?: string | null
          client_notes?: string | null
          client_phone?: string | null
          completed_at?: string | null
          created_at?: string
          current_run_id?: string
          delivery_access_notes?: string | null
          delivery_address_line1: string
          delivery_address_line2?: string | null
          delivery_city: string
          delivery_company?: string | null
          delivery_contact_email?: string | null
          delivery_contact_name: string
          delivery_contact_phone: string
          delivery_notes?: string | null
          delivery_postcode: string
          delivery_time_from?: string | null
          delivery_time_to?: string | null
          distance_miles?: number | null
          driver_external_id?: string | null
          driver_id?: string | null
          driver_name?: string | null
          earliest_delivery_date?: string | null
          external_job_number?: string | null
          has_delivery_inspection?: boolean
          has_pickup_inspection?: boolean
          id?: string
          is_hidden?: boolean
          is_test?: boolean
          job_date?: string | null
          job_notes?: string | null
          job_source?: string | null
          job_type?: string | null
          maps_validated?: boolean
          notify_customer_on_arrival?: boolean
          notify_customer_on_complete?: boolean
          notify_customer_on_start?: boolean
          org_id: string
          other_expenses?: number | null
          pickup_access_notes?: string | null
          pickup_address_line1: string
          pickup_address_line2?: string | null
          pickup_city: string
          pickup_company?: string | null
          pickup_contact_email?: string | null
          pickup_contact_name: string
          pickup_contact_phone: string
          pickup_notes?: string | null
          pickup_postcode: string
          pickup_time_from?: string | null
          pickup_time_to?: string | null
          pod_pdf_url?: string | null
          priority?: string | null
          promise_by_time?: string | null
          rebooked_from_job_id?: string | null
          route_distance_miles?: number | null
          route_eta_minutes?: number | null
          route_order?: number | null
          sheet_job_id?: string | null
          sheet_row_index?: number | null
          sort_order?: number | null
          status?: string
          sync_to_map?: boolean | null
          updated_at?: string
          vehicle_colour: string
          vehicle_fuel_type?: string | null
          vehicle_make: string
          vehicle_model: string
          vehicle_reg: string
          vehicle_type?: string | null
          vehicle_year?: string | null
        }
        Update: {
          cancellation_reason?: string | null
          catalogue_image_path?: string | null
          caz_ulez_flag?: string | null
          client_company?: string | null
          client_email?: string | null
          client_id?: string | null
          client_name?: string | null
          client_notes?: string | null
          client_phone?: string | null
          completed_at?: string | null
          created_at?: string
          current_run_id?: string
          delivery_access_notes?: string | null
          delivery_address_line1?: string
          delivery_address_line2?: string | null
          delivery_city?: string
          delivery_company?: string | null
          delivery_contact_email?: string | null
          delivery_contact_name?: string
          delivery_contact_phone?: string
          delivery_notes?: string | null
          delivery_postcode?: string
          delivery_time_from?: string | null
          delivery_time_to?: string | null
          distance_miles?: number | null
          driver_external_id?: string | null
          driver_id?: string | null
          driver_name?: string | null
          earliest_delivery_date?: string | null
          external_job_number?: string | null
          has_delivery_inspection?: boolean
          has_pickup_inspection?: boolean
          id?: string
          is_hidden?: boolean
          is_test?: boolean
          job_date?: string | null
          job_notes?: string | null
          job_source?: string | null
          job_type?: string | null
          maps_validated?: boolean
          notify_customer_on_arrival?: boolean
          notify_customer_on_complete?: boolean
          notify_customer_on_start?: boolean
          org_id?: string
          other_expenses?: number | null
          pickup_access_notes?: string | null
          pickup_address_line1?: string
          pickup_address_line2?: string | null
          pickup_city?: string
          pickup_company?: string | null
          pickup_contact_email?: string | null
          pickup_contact_name?: string
          pickup_contact_phone?: string
          pickup_notes?: string | null
          pickup_postcode?: string
          pickup_time_from?: string | null
          pickup_time_to?: string | null
          pod_pdf_url?: string | null
          priority?: string | null
          promise_by_time?: string | null
          rebooked_from_job_id?: string | null
          route_distance_miles?: number | null
          route_eta_minutes?: number | null
          route_order?: number | null
          sheet_job_id?: string | null
          sheet_row_index?: number | null
          sort_order?: number | null
          status?: string
          sync_to_map?: boolean | null
          updated_at?: string
          vehicle_colour?: string
          vehicle_fuel_type?: string | null
          vehicle_make?: string
          vehicle_model?: string
          vehicle_reg?: string
          vehicle_type?: string | null
          vehicle_year?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "active_driver_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "driver_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_rebooked_from_job_id_fkey"
            columns: ["rebooked_from_job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_documents: {
        Row: {
          created_at: string
          document_type: string
          expires_at: string | null
          file_name: string
          file_url: string
          id: string
          org_id: string
          related_id: string
          related_type: string
          updated_at: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string
          document_type: string
          expires_at?: string | null
          file_name: string
          file_url: string
          id?: string
          org_id: string
          related_id: string
          related_type: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          document_type?: string
          expires_at?: string | null
          file_name?: string
          file_url?: string
          id?: string
          org_id?: string
          related_id?: string
          related_type?: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: []
      }
      organisations: {
        Row: {
          bank_account_name: string | null
          bank_account_number: string | null
          bank_name: string | null
          bank_sort_code: string | null
          billing_plan: string | null
          branding_name: string | null
          company_number: string | null
          created_at: string
          id: string
          late_payment_notice: boolean
          legal_name: string | null
          logo_url: string | null
          main_contact_email: string | null
          main_contact_name: string | null
          main_contact_phone: string | null
          max_users: number | null
          name: string
          notes: string | null
          primary_colour: string | null
          registered_address: string | null
          status: string
          trading_address: string | null
          updated_at: string
          vat_number: string | null
          vat_registered: boolean
        }
        Insert: {
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_name?: string | null
          bank_sort_code?: string | null
          billing_plan?: string | null
          branding_name?: string | null
          company_number?: string | null
          created_at?: string
          id?: string
          late_payment_notice?: boolean
          legal_name?: string | null
          logo_url?: string | null
          main_contact_email?: string | null
          main_contact_name?: string | null
          main_contact_phone?: string | null
          max_users?: number | null
          name: string
          notes?: string | null
          primary_colour?: string | null
          registered_address?: string | null
          status?: string
          trading_address?: string | null
          updated_at?: string
          vat_number?: string | null
          vat_registered?: boolean
        }
        Update: {
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_name?: string | null
          bank_sort_code?: string | null
          billing_plan?: string | null
          branding_name?: string | null
          company_number?: string | null
          created_at?: string
          id?: string
          late_payment_notice?: boolean
          legal_name?: string | null
          logo_url?: string | null
          main_contact_email?: string | null
          main_contact_name?: string | null
          main_contact_phone?: string | null
          max_users?: number | null
          name?: string
          notes?: string | null
          primary_colour?: string | null
          registered_address?: string | null
          status?: string
          trading_address?: string | null
          updated_at?: string
          vat_number?: string | null
          vat_registered?: boolean
        }
        Relationships: []
      }
      permission_audit_log: {
        Row: {
          action: string
          actor_email: string | null
          actor_user_id: string | null
          created_at: string
          id: string
          new_grant_type: string | null
          old_grant_type: string | null
          permission_key: string
          reason: string | null
          target_user_id: string
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_user_id?: string | null
          created_at?: string
          id?: string
          new_grant_type?: string | null
          old_grant_type?: string | null
          permission_key: string
          reason?: string | null
          target_user_id: string
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_user_id?: string | null
          created_at?: string
          id?: string
          new_grant_type?: string | null
          old_grant_type?: string | null
          permission_key?: string
          reason?: string | null
          target_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "permission_audit_log_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "permission_audit_log_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "permission_audit_log_actor_user_id_fkey"
            columns: ["actor_user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
          {
            foreignKeyName: "permission_audit_log_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions_catalog"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "permission_audit_log_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["permission_key"]
          },
          {
            foreignKeyName: "permission_audit_log_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "permission_audit_log_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "permission_audit_log_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
        ]
      }
      permissions_catalog: {
        Row: {
          category: string
          created_at: string
          description: string | null
          is_sensitive: boolean
          key: string
          label: string
        }
        Insert: {
          category: string
          created_at?: string
          description?: string | null
          is_sensitive?: boolean
          key: string
          label: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          is_sensitive?: boolean
          key?: string
          label?: string
        }
        Relationships: []
      }
      photos: {
        Row: {
          archived_at: string | null
          backend: string
          backend_ref: string | null
          created_at: string
          damage_item_id: string | null
          id: string
          inspection_id: string | null
          job_id: string
          label: string | null
          org_id: string
          run_id: string | null
          thumbnail_url: string | null
          type: string
          updated_at: string
          url: string
        }
        Insert: {
          archived_at?: string | null
          backend?: string
          backend_ref?: string | null
          created_at?: string
          damage_item_id?: string | null
          id?: string
          inspection_id?: string | null
          job_id: string
          label?: string | null
          org_id: string
          run_id?: string | null
          thumbnail_url?: string | null
          type: string
          updated_at?: string
          url: string
        }
        Update: {
          archived_at?: string | null
          backend?: string
          backend_ref?: string | null
          created_at?: string
          damage_item_id?: string | null
          id?: string
          inspection_id?: string | null
          job_id?: string
          label?: string | null
          org_id?: string
          run_id?: string | null
          thumbnail_url?: string | null
          type?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "photos_damage_item_id_fkey"
            columns: ["damage_item_id"]
            isOneToOne: false
            referencedRelation: "damage_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photos_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photos_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photos_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      pricing_snapshots: {
        Row: {
          applied_price: number | null
          breakdown: Json
          confidence: string | null
          created_at: string
          created_by: string | null
          id: string
          inputs: Json
          is_final_invoice_price: boolean
          job_id: string
          missing_inputs: Json
          org_id: string
          reasons: Json
          source: string
          suggested_price: number | null
          warnings: Json
        }
        Insert: {
          applied_price?: number | null
          breakdown?: Json
          confidence?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          inputs?: Json
          is_final_invoice_price?: boolean
          job_id: string
          missing_inputs?: Json
          org_id: string
          reasons?: Json
          source?: string
          suggested_price?: number | null
          warnings?: Json
        }
        Update: {
          applied_price?: number | null
          breakdown?: Json
          confidence?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          inputs?: Json
          is_final_invoice_price?: boolean
          job_id?: string
          missing_inputs?: Json
          org_id?: string
          reasons?: Json
          source?: string
          suggested_price?: number | null
          warnings?: Json
        }
        Relationships: []
      }
      push_config: {
        Row: {
          id: boolean
          updated_at: string
          vapid_private_key: string
          vapid_public_key: string
          vapid_subject: string
        }
        Insert: {
          id?: boolean
          updated_at?: string
          vapid_private_key: string
          vapid_public_key: string
          vapid_subject: string
        }
        Update: {
          id?: boolean
          updated_at?: string
          vapid_private_key?: string
          vapid_public_key?: string
          vapid_subject?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          failure_count: number
          id: string
          last_success_at: string | null
          p256dh: string
          platform: string | null
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          failure_count?: number
          id?: string
          last_success_at?: string | null
          p256dh: string
          platform?: string | null
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          failure_count?: number
          id?: string
          last_success_at?: string | null
          p256dh?: string
          platform?: string | null
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      qr_confirmations: {
        Row: {
          confirmed_at: string | null
          created_at: string
          customer_name: string | null
          event_type: string
          expires_at: string
          id: string
          job_id: string
          notes: string | null
          token: string
        }
        Insert: {
          confirmed_at?: string | null
          created_at?: string
          customer_name?: string | null
          event_type: string
          expires_at?: string
          id?: string
          job_id: string
          notes?: string | null
          token?: string
        }
        Update: {
          confirmed_at?: string | null
          created_at?: string
          customer_name?: string | null
          event_type?: string
          expires_at?: string
          id?: string
          job_id?: string
          notes?: string | null
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "qr_confirmations_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permission_templates: {
        Row: {
          created_at: string
          is_allowed: boolean
          permission_key: string
          role: string
        }
        Insert: {
          created_at?: string
          is_allowed?: boolean
          permission_key: string
          role: string
        }
        Update: {
          created_at?: string
          is_allowed?: boolean
          permission_key?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permission_templates_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions_catalog"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "role_permission_templates_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["permission_key"]
          },
        ]
      }
      user_permission_overrides: {
        Row: {
          created_at: string
          grant_type: string
          granted_by: string | null
          id: string
          permission_key: string
          reason: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          grant_type: string
          granted_by?: string | null
          id?: string
          permission_key: string
          reason?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          grant_type?: string
          granted_by?: string | null
          id?: string
          permission_key?: string
          reason?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_permission_overrides_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions_catalog"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "user_permission_overrides_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["permission_key"]
          },
          {
            foreignKeyName: "user_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
        ]
      }
      user_profiles: {
        Row: {
          account_status: string
          activated_at: string | null
          activated_by: string | null
          auth_user_id: string
          avatar_url: string | null
          client_id: string | null
          created_at: string
          display_name: string | null
          email: string
          first_name: string | null
          full_name: string | null
          id: string
          internal_notes: string | null
          is_protected: boolean
          last_name: string | null
          mobile: string | null
          org_id: string | null
          permissions: Json
          phone: string | null
          profile_photo_path: string | null
          role: string
          suspended_at: string | null
          suspended_by: string | null
          suspension_reason: string | null
          updated_at: string
        }
        Insert: {
          account_status?: string
          activated_at?: string | null
          activated_by?: string | null
          auth_user_id: string
          avatar_url?: string | null
          client_id?: string | null
          created_at?: string
          display_name?: string | null
          email: string
          first_name?: string | null
          full_name?: string | null
          id?: string
          internal_notes?: string | null
          is_protected?: boolean
          last_name?: string | null
          mobile?: string | null
          org_id?: string | null
          permissions?: Json
          phone?: string | null
          profile_photo_path?: string | null
          role?: string
          suspended_at?: string | null
          suspended_by?: string | null
          suspension_reason?: string | null
          updated_at?: string
        }
        Update: {
          account_status?: string
          activated_at?: string | null
          activated_by?: string | null
          auth_user_id?: string
          avatar_url?: string | null
          client_id?: string | null
          created_at?: string
          display_name?: string | null
          email?: string
          first_name?: string | null
          full_name?: string | null
          id?: string
          internal_notes?: string | null
          is_protected?: boolean
          last_name?: string | null
          mobile?: string | null
          org_id?: string | null
          permissions?: Json
          phone?: string | null
          profile_photo_path?: string | null
          role?: string
          suspended_at?: string | null
          suspended_by?: string | null
          suspension_reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_profiles_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_catalogue_images: {
        Row: {
          body_type: string | null
          colour: string
          created_at: string
          created_by: string | null
          generation: string | null
          id: string
          image_path: string
          make: string
          model: string
          year_from: number
          year_to: number
        }
        Insert: {
          body_type?: string | null
          colour: string
          created_at?: string
          created_by?: string | null
          generation?: string | null
          id?: string
          image_path: string
          make: string
          model: string
          year_from: number
          year_to: number
        }
        Update: {
          body_type?: string | null
          colour?: string
          created_at?: string
          created_by?: string | null
          generation?: string | null
          id?: string
          image_path?: string
          make?: string
          model?: string
          year_from?: number
          year_to?: number
        }
        Relationships: []
      }
      vehicle_make_aliases: {
        Row: {
          alias: string
          created_at: string
          make: string
        }
        Insert: {
          alias: string
          created_at?: string
          make: string
        }
        Update: {
          alias?: string
          created_at?: string
          make?: string
        }
        Relationships: []
      }
    }
    Views: {
      active_driver_profiles: {
        Row: {
          address_line1: string | null
          address_line2: string | null
          archive_reason: string | null
          archived_at: string | null
          archived_by: string | null
          city: string | null
          created_at: string | null
          date_of_birth: string | null
          display_name: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          employment_type: string | null
          full_name: string | null
          id: string | null
          is_active: boolean | null
          licence_categories: string[] | null
          licence_expiry: string | null
          licence_number: string | null
          notes: string | null
          org_id: string | null
          phone: string | null
          postcode: string | null
          restore_note: string | null
          restored_at: string | null
          restored_by: string | null
          start_date: string | null
          trade_plate_number: string | null
          updated_at: string | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "driver_profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "driver_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "driver_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "driver_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
        ]
      }
      user_effective_permissions: {
        Row: {
          is_allowed: boolean | null
          permission_key: string | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "role_permission_templates_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions_catalog"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "role_permission_templates_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["permission_key"]
          },
        ]
      }
      user_permission_overrides_detailed: {
        Row: {
          created_at: string | null
          grant_type: string | null
          granted_by: string | null
          granted_by_email: string | null
          id: string | null
          is_sensitive: boolean | null
          permission_category: string | null
          permission_description: string | null
          permission_key: string | null
          permission_label: string | null
          reason: string | null
          updated_at: string | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_permission_overrides_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions_catalog"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "user_permission_overrides_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["permission_key"]
          },
          {
            foreignKeyName: "user_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_effective_permissions"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_permissions_matrix"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "user_permission_overrides_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["auth_user_id"]
          },
        ]
      }
      user_permissions_matrix: {
        Row: {
          category: string | null
          email: string | null
          is_allowed: boolean | null
          org_id: string | null
          permission_key: string | null
          permission_label: string | null
          role: string | null
          user_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organisations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      abort_eligible_statuses: { Args: never; Returns: string[] }
      activate_user_account: {
        Args: { p_target_user_id: string }
        Returns: {
          account_status: string
          activated_at: string | null
          activated_by: string | null
          auth_user_id: string
          avatar_url: string | null
          client_id: string | null
          created_at: string
          display_name: string | null
          email: string
          first_name: string | null
          full_name: string | null
          id: string
          internal_notes: string | null
          is_protected: boolean
          last_name: string | null
          mobile: string | null
          org_id: string | null
          permissions: Json
          phone: string | null
          profile_photo_path: string | null
          role: string
          suspended_at: string | null
          suspended_by: string | null
          suspension_reason: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "user_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      allocate_credit_note_number: {
        Args: { p_org_id: string }
        Returns: string
      }
      allocate_invoice_number: { Args: { p_org_id: string }; Returns: string }
      archive_driver_profile: {
        Args: {
          p_reason?: string
          p_suspend_account?: boolean
          p_target_user_id: string
        }
        Returns: {
          address_line1: string | null
          address_line2: string | null
          archive_reason: string | null
          archived_at: string | null
          archived_by: string | null
          automatic_capable: boolean
          availability_notes: string | null
          bank_captured: boolean
          city: string | null
          created_at: string
          date_joined: string | null
          date_of_birth: string | null
          display_name: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          employment_type: string | null
          endorsements: string | null
          ev_capable: boolean
          full_name: string
          home_postcode: string | null
          id: string
          is_active: boolean
          licence_categories: string[] | null
          licence_expiry: string | null
          licence_number: string | null
          manual_capable: boolean
          max_daily_distance: number | null
          notes: string | null
          org_id: string
          pay_basis: string | null
          pay_rate: number | null
          payout_terms: string | null
          phone: string | null
          postcode: string | null
          preferred_regions: string[] | null
          prestige_approved: boolean
          restore_note: string | null
          restored_at: string | null
          restored_by: string | null
          right_to_work: string | null
          start_date: string | null
          trade_plate_number: string | null
          unavailable_regions: string[] | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "driver_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      can_actor_manage_permission: {
        Args: {
          p_actor_user_id: string
          p_grant_type: string
          p_permission_key: string
          p_target_user_id: string
        }
        Returns: boolean
      }
      can_actor_manage_target_user: {
        Args: { p_actor_user_id: string; p_target_user_id: string }
        Returns: boolean
      }
      acknowledge_attention_exception: {
        Args: { p_exception_id: string; p_job_id?: string; p_org_id?: string; p_note?: string; p_snoozed_until?: string }
        Returns: undefined
      }
      defer_invoice_correction: {
        Args: { p_invoice_id: string; p_reason: string; p_abort_id?: string; p_revised_fee?: number; p_expected_fee?: number; p_client_confirmed?: boolean }
        Returns: string
      }
      withdraw_invoice_correction: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      cancel_invoice_authorised: {
        Args: { p_invoice_id: string; p_reason: string; p_authorise_credit: boolean; p_expected_status?: string; p_expected_total?: number }
        Returns: string
      }
      cancel_invoice: {
        Args: { p_invoice_id: string; p_reason: string }
        Returns: string
      }
      canonical_make: { Args: { p: string }; Returns: string }
      complete_job: {
        Args: { p_job_id: string; p_notes?: string }
        Returns: {
          cancellation_reason: string | null
          catalogue_image_path: string | null
          caz_ulez_flag: string | null
          client_company: string | null
          client_email: string | null
          client_id: string | null
          client_name: string | null
          client_notes: string | null
          client_phone: string | null
          completed_at: string | null
          created_at: string
          current_run_id: string
          delivery_access_notes: string | null
          delivery_address_line1: string
          delivery_address_line2: string | null
          delivery_city: string
          delivery_company: string | null
          delivery_contact_email: string | null
          delivery_contact_name: string
          delivery_contact_phone: string
          delivery_notes: string | null
          delivery_postcode: string
          delivery_time_from: string | null
          delivery_time_to: string | null
          distance_miles: number | null
          driver_external_id: string | null
          driver_id: string | null
          driver_name: string | null
          earliest_delivery_date: string | null
          external_job_number: string | null
          has_delivery_inspection: boolean
          has_pickup_inspection: boolean
          id: string
          is_hidden: boolean
          is_test: boolean
          job_date: string | null
          job_notes: string | null
          job_source: string | null
          job_type: string | null
          maps_validated: boolean
          notify_customer_on_arrival: boolean
          notify_customer_on_complete: boolean
          notify_customer_on_start: boolean
          org_id: string
          other_expenses: number | null
          pickup_access_notes: string | null
          pickup_address_line1: string
          pickup_address_line2: string | null
          pickup_city: string
          pickup_company: string | null
          pickup_contact_email: string | null
          pickup_contact_name: string
          pickup_contact_phone: string
          pickup_notes: string | null
          pickup_postcode: string
          pickup_time_from: string | null
          pickup_time_to: string | null
          pod_pdf_url: string | null
          priority: string | null
          promise_by_time: string | null
          rebooked_from_job_id: string | null
          route_distance_miles: number | null
          route_eta_minutes: number | null
          route_order: number | null
          sheet_job_id: string | null
          sheet_row_index: number | null
          sort_order: number | null
          status: string
          sync_to_map: boolean | null
          updated_at: string
          vehicle_colour: string
          vehicle_fuel_type: string | null
          vehicle_make: string
          vehicle_model: string
          vehicle_reg: string
          vehicle_type: string | null
          vehicle_year: string | null
        }
        SetofOptions: {
          from: "*"
          to: "jobs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      confirm_job_abort: {
        Args: {
          p_contact_name: string
          p_expected_status?: string
          p_job_id: string
          p_no_name_exception?: boolean
        }
        Returns: Json
      }
      create_abort_replacement_job: {
        Args: { p_job_id: string }
        Returns: Json
      }
      current_actor_email: { Args: never; Returns: string }
      current_driver_profile_id: { Args: never; Returns: string }
      current_user_has_permission: {
        Args: { p_permission_key: string }
        Returns: boolean
      }
      delete_user_permission_override:
        | {
            Args: { p_permission_key: string; p_target_user_id: string }
            Returns: undefined
          }
        | {
            Args: {
              p_permission_key: string
              p_reason?: string
              p_target_user_id: string
            }
            Returns: undefined
          }
      dismiss_job_abort_request: {
        Args: { p_note?: string; p_request_id: string }
        Returns: Json
      }
      driver_can_access_expense: {
        Args: { p_expense_id: string }
        Returns: boolean
      }
      driver_can_read_inspection_evidence: {
        Args: { p_inspection_id: string }
        Returns: boolean
      }
      driver_can_read_job_evidence: {
        Args: { p_job_id: string }
        Returns: boolean
      }
      driver_can_use_job_path: { Args: { p_name: string }; Returns: boolean }
      driver_owns_job: { Args: { p_job_id: string }; Returns: boolean }
      expense_is_invoiced: { Args: { p_expense_id: string }; Returns: boolean }
      get_driver_digital_id: {
        Args: { p_user_id?: string | null }
        Returns: Json
      }
      set_driver_digital_id_photo: {
        Args: { p_user_id: string; p_photo_path?: string | null }
        Returns: undefined
      }
      get_vehicle_catalogue_image: {
        Args: {
          p_colour?: string
          p_make: string
          p_model: string
          p_year: number
        }
        Returns: string
      }
      is_admin_or_super_admin: { Args: never; Returns: boolean }
      is_protected_user: { Args: { p_user_id: string }; Returns: boolean }
      is_super_admin: { Args: never; Returns: boolean }
      job_current_run_id: { Args: { p_job_id: string }; Returns: string }
      link_jobs_to_client: {
        Args: { p_client_id: string; p_job_ids: string[] }
        Returns: number
      }
      link_unlinked_photos_to_inspection: {
        Args: { p_inspection_type: string; p_job_id: string; p_org_id: string }
        Returns: undefined
      }
      next_job_number: { Args: never; Returns: string }
      normalize_client_name: { Args: { input: string }; Returns: string }
      notify_customer_job_aborted: {
        Args: { p_abort_id: string }
        Returns: Json
      }
      portal_can_read_invoice_pdf: {
        Args: { p_object_name: string }
        Returns: boolean
      }
      portal_client_id: { Args: never; Returns: string }
      portal_context: { Args: never; Returns: Json }
      portal_get_invoice: { Args: { p_invoice_id: string }; Returns: Json }
      portal_get_job: { Args: { p_job_id: string }; Returns: Json }
      portal_list_invoices: { Args: never; Returns: Json }
      portal_list_jobs: { Args: never; Returns: Json }
      qr_confirm: {
        Args: { p_customer_name: string; p_notes?: string; p_token: string }
        Returns: Json
      }
      qr_lookup: { Args: { p_token: string }; Returns: Json }
      complete_missing_signatures: {
        Args: {
          p_job: string
          p_inspection: string
          p_version: string
          p_batch: string
          p_driver: boolean
          p_customer: boolean
        }
        Returns: undefined
      }
      reopen_job: {
        Args: { p_job_id: string; p_notes?: string }
        Returns: Json
      }
      request_job_abort: { Args: { p_job_id: string }; Returns: Json }
      resolve_catalogue_image: {
        Args: {
          p_colour?: string
          p_make: string
          p_model: string
          p_year: string
        }
        Returns: string
      }
      restore_driver_profile: {
        Args: {
          p_reactivate_account?: boolean
          p_restore_note?: string
          p_target_user_id: string
        }
        Returns: {
          address_line1: string | null
          address_line2: string | null
          archive_reason: string | null
          archived_at: string | null
          archived_by: string | null
          automatic_capable: boolean
          availability_notes: string | null
          bank_captured: boolean
          city: string | null
          created_at: string
          date_joined: string | null
          date_of_birth: string | null
          display_name: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          employment_type: string | null
          endorsements: string | null
          ev_capable: boolean
          full_name: string
          home_postcode: string | null
          id: string
          is_active: boolean
          licence_categories: string[] | null
          licence_expiry: string | null
          licence_number: string | null
          manual_capable: boolean
          max_daily_distance: number | null
          notes: string | null
          org_id: string
          pay_basis: string | null
          pay_rate: number | null
          payout_terms: string | null
          phone: string | null
          postcode: string | null
          preferred_regions: string[] | null
          prestige_approved: boolean
          restore_note: string | null
          restored_at: string | null
          restored_by: string | null
          right_to_work: string | null
          start_date: string | null
          trade_plate_number: string | null
          unavailable_regions: string[] | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "driver_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      amend_approved_job_abort_claim: {
        Args: {
          p_client_confirmed?: boolean
          p_abort_id: string
          p_new_amount: number
          p_reason: string
          p_expected_amount: number
        }
        Returns: Json
      }
      correct_invoiced_job_abort_fee: {
        Args: {
          p_abort_id: string
          p_original_invoice_id: string
          p_new_amount: number
          p_expected_amount: number
          p_reason: string
          p_client_confirmed: boolean
          p_multi_job_acknowledged?: boolean
          p_paid_acknowledged?: boolean
        }
        Returns: Json
      }
      correct_invoiced_job_abort_fee_authorised: {
        Args: {
          p_abort_id: string
          p_original_invoice_id: string
          p_new_amount: number
          p_expected_amount: number
          p_reason: string
          p_client_confirmed: boolean
          p_authorise_credit: boolean
          p_expected_invoice_status?: string
          p_expected_invoice_total?: number
          p_multi_job_acknowledged?: boolean
          p_paid_acknowledged?: boolean
        }
        Returns: Json
      }
      review_job_abort_claim: {
        Args: {
          p_client_confirmed?: boolean
          p_abort_id: string
          p_amount?: number
          p_decision: string
          p_note?: string
        }
        Returns: Json
      }
      role_rank: { Args: { p_role: string }; Returns: number }
      rollback_inspection_submission: {
        Args: {
          p_job_id: string
          p_reason?: string
          p_submission_session_id: string
        }
        Returns: Json
      }
      same_org_as_target: { Args: { target_org_id: string }; Returns: boolean }
      submit_inspection: {
        Args: {
          p_damage_items: Json
          p_inspection: Json
          p_job_id: string
          p_submission_session_id?: string
          p_type: string
        }
        Returns: Json
      }
      super_admin_override_job_status: {
        Args: { p_job_id: string; p_new_status: string; p_reason: string }
        Returns: Json
      }
      suspend_user_account: {
        Args: { p_reason?: string; p_target_user_id: string }
        Returns: {
          account_status: string
          activated_at: string | null
          activated_by: string | null
          auth_user_id: string
          avatar_url: string | null
          client_id: string | null
          created_at: string
          display_name: string | null
          email: string
          first_name: string | null
          full_name: string | null
          id: string
          internal_notes: string | null
          is_protected: boolean
          last_name: string | null
          mobile: string | null
          org_id: string | null
          permissions: Json
          phone: string | null
          profile_photo_path: string | null
          role: string
          suspended_at: string | null
          suspended_by: string | null
          suspension_reason: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "user_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      upsert_user_permission_override: {
        Args: {
          p_grant_type: string
          p_permission_key: string
          p_reason?: string
          p_target_user_id: string
        }
        Returns: {
          created_at: string
          grant_type: string
          granted_by: string | null
          id: string
          permission_key: string
          reason: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "user_permission_overrides"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      user_account_status: { Args: never; Returns: string }
      user_has_permission: {
        Args: { p_permission_key: string; p_user_id: string }
        Returns: boolean
      }
      user_org_id: { Args: never; Returns: string }
      user_role: { Args: never; Returns: string }
      vehicle_name_norm: { Args: { p: string }; Returns: string }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
