/** Tipos de dominio compartidos por las tres interfaces. */
export type EventStatus =
  | 'DRAFT'
  | 'LOBBY'
  | 'COUNTDOWN'
  | 'VOTING'
  | 'PAUSED'
  | 'ROUND_CLOSED'
  | 'TRANSITION'
  | 'TIEBREAK'
  | 'CALCULATING'
  | 'RESULTS_READY'
  | 'AWARDS'
  | 'FINISHED';

export interface AwardEntry {
  place: 1 | 2 | 3 | 4;
  public_code: string;
  photo_mobile_path: string;
  photo_hd_path: string;
  average_display: string;
  valid_votes: number;
  eligible_voters: number;
  name: string | null;
}

export interface PublicSettings {
  vote_seconds: number;
  transition_seconds: number;
  countdown_seconds: number;
  sounds_enabled: boolean;
  music_enabled: boolean;
  animations_level: 'full' | 'reduced';
  min_participation_pct: number;
  tiebreak_draw_enabled: boolean;
}

export interface PublicState {
  event_id: string;
  event_code: string;
  name: string;
  description: string;
  logo_path: string | null;
  is_demo: boolean;
  status: EventStatus;
  paused_from: EventStatus | null;
  round_id: string | null;
  round_kind: 'main' | 'tiebreak' | null;
  round_number: number | null;
  total_rounds: number;
  photo_public_code: string | null;
  photo_mobile_path: string | null;
  photo_hd_path: string | null;
  next_photo_mobile_path: string | null;
  next_photo_hd_path: string | null;
  phase_started_at: string | null;
  phase_ends_at: string | null;
  paused_remaining_ms: number | null;
  awards_step: number;
  awards_replay: number;
  awards: AwardEntry[];
  extra: {
    tiebreak_pending?: number;
    tiebreak_running?: boolean;
    tiebreak_photos?: number;
    draws?: { candidates: string[]; order: string[]; performed_at: string }[];
  };
  settings: PublicSettings;
  version: number;
  updated_at: string;
  server_time?: string;
}

export interface RoundProgress {
  round_id: string | null;
  round_eligible: number | null;
  votes: number;
  min_required: number;
  connected: number;
  eligible_families: number;
  activated_families: number;
  registered_families: number;
  server_time: string;
}

export type BlockReason = 'own_photo' | 'not_eligible' | 'tiebreak_excluded' | null;

export interface VoterState {
  ok: true;
  family_label: string;
  event_code: string;
  eligible: boolean;
  round_id: string | null;
  my_score: number | null;
  revision: number | null;
  block_reason: BlockReason;
  server_time: string;
}

export interface EventRow {
  id: string;
  code: string;
  name: string;
  description: string;
  event_date: string | null;
  logo_path: string | null;
  is_demo: boolean;
  archived_at: string | null;
  status: EventStatus;
  photos_locked_at: string | null;
  created_at: string;
  /** Solo demostraciones: las familias simuladas votan solas (migración 0006). */
  demo_autopilot?: boolean;
}

export interface EventSettingsRow {
  event_id: string;
  vote_seconds: number;
  transition_seconds: number;
  countdown_seconds: number;
  min_participation_pct: number;
  max_extensions_per_round: number;
  extension_seconds: number;
  allow_early_close: boolean;
  auto_advance: boolean;
  repeat_pending_at_end: boolean;
  tiebreak_draw_enabled: boolean;
  sounds_enabled: boolean;
  music_enabled: boolean;
  animations_level: 'full' | 'reduced';
  data_retention_days: number;
  /** Migración 0007: 'general' = un solo código/QR para todos; 'family_codes' = código por familia. */
  access_mode?: 'general' | 'family_codes';
  /** Migración 0007: pedir el nombre al ingresar. */
  ask_voter_name?: boolean;
}

export interface FamilyRow {
  id: string;
  event_id: string;
  label: string;
  pseudonym: string;
  eligible: boolean;
  is_simulated: boolean;
}

export interface ParticipantRowDb {
  id: string;
  event_id: string;
  family_id: string | null;
  full_name: string;
  internal_code: string;
  reveal_name_authorized: boolean;
}

export interface PhotoRow {
  id: string;
  event_id: string;
  participant_id: string | null;
  public_code: string | null;
  public_number: number | null;
  mobile_path: string;
  hd_path: string;
  thumb_path: string;
  sha256: string;
  original_mime: string;
  width: number;
  height: number;
  bytes_mobile: number;
  bytes_hd: number;
  created_at: string;
}

export interface FamilyStatus {
  family_id: string;
  label: string;
  pseudonym: string;
  code_status: 'none' | 'active' | 'used' | 'revoked';
  activated: boolean;
  connected: boolean;
  eligible: boolean;
  participants: number;
}

export interface Dashboard {
  status: EventStatus;
  participants: number;
  participants_without_family: number;
  participants_without_photo: number;
  families: number;
  families_with_code: number;
  families_activated: number;
  families_eligible: number;
  families_connected: number;
  photos: number;
  photos_unassigned: number;
  votes: number;
  tiebreak_votes: number;
  rounds_total: number;
  rounds_closed: number;
  rounds_pending: number;
  failed_activations_10m: number;
}

export interface RoundOverview {
  status: EventStatus;
  paused_from: EventStatus | null;
  current: {
    round_id: string;
    seq: number;
    kind: 'main' | 'tiebreak';
    status: string;
    photo_id: string;
    public_code: string;
    thumb_path: string;
    mobile_path: string;
    eligible: number;
    votes: number;
    min_required: number;
    extensions_used: number;
    max_extensions: number;
    repeat_count: number;
    closes_at: string | null;
  } | null;
  next: { round_id: string; seq: number; kind: string; public_code: string; thumb_path: string } | null;
  auto_advance: boolean;
  allow_early_close: boolean;
  connected: number;
  eligible_families: number;
  pending_rounds: { round_id: string; seq: number; kind: string; public_code: string; votes: number; eligible: number }[];
  rounds_done: number;
  rounds_total: number;
  tiebreaks: { id: string; status: string; photos: number; positions: number[]; eligible: number; draws: number }[];
  awards_step: number;
  has_final: boolean;
  server_time: string;
}

export const STATUS_LABELS: Record<EventStatus, string> = {
  DRAFT: 'Borrador',
  LOBBY: 'Sala de espera',
  COUNTDOWN: 'Cuenta regresiva',
  VOTING: 'Votación abierta',
  PAUSED: 'En pausa',
  ROUND_CLOSED: 'Ronda cerrada',
  TRANSITION: 'Transición',
  TIEBREAK: 'Desempate',
  CALCULATING: 'Calculando',
  RESULTS_READY: 'Resultados listos',
  AWARDS: 'Premiación',
  FINISHED: 'Finalizado',
};
