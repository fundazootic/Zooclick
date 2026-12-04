import { supabase } from "@/lib/supabase";
import { toAppError } from "@/lib/errors";
import type {
  Dashboard,
  EventRow,
  EventSettingsRow,
  FamilyRow,
  FamilyStatus,
  ParticipantRowDb,
  PhotoRow,
  RoundOverview,
} from "@/types/domain";
import type { ParticipantRow } from "@/lib/csv";
import { callRpc } from "./rpc";

async function must<T>(
  p: PromiseLike<{ data: T | null; error: unknown }>,
): Promise<T> {
  const { data, error } = await p;
  if (error) throw toAppError(error);
  return data as T;
}

export interface GeneratedCode {
  family_id: string;
  label: string;
  access_code: string;
}

export const adminApi = {
  // ---------------- Sesión administrativa ----------------
  myRole: async (): Promise<"admin" | "operator" | null> => {
    const { data: user } = await supabase.auth.getUser();
    if (!user.user) return null;
    const { data } = await supabase
      .from("admin_users")
      .select("role")
      .eq("user_id", user.user.id)
      .maybeSingle();
    return (data?.role as "admin" | "operator" | undefined) ?? null;
  },

  // ---------------- Eventos ----------------
  listEvents: () =>
    must<EventRow[]>(
      supabase
        .from("events")
        .select(
          "id, code, name, description, event_date, logo_path, is_demo, archived_at, status, photos_locked_at, created_at",
        )
        .order("created_at", { ascending: false }),
    ),
  getEvent: (id: string) =>
    must<EventRow>(supabase.from("events").select("*").eq("id", id).single()),
  createEvent: (
    name: string,
    description: string,
    date: string | null,
    isDemo: boolean,
  ) =>
    callRpc<string>("admin_create_event", {
      p_name: name,
      p_description: description,
      p_event_date: date,
      p_is_demo: isDemo,
    }),
  duplicateEvent: (source: string, name: string, asDemo: boolean) =>
    callRpc<string>("admin_duplicate_event", {
      p_source: source,
      p_name: name,
      p_as_demo: asDemo,
    }),
  updateEvent: (
    id: string,
    patch: Partial<
      Pick<EventRow, "name" | "description" | "event_date" | "logo_path">
    >,
  ) => must(supabase.from("events").update(patch).eq("id", id)),
  archiveEvent: (id: string, archive: boolean) =>
    callRpc<void>("admin_archive_event", { p_event: id, p_archive: archive }),
  deleteEvent: (id: string, confirmCode: string) =>
    callRpc<{
      deleted: boolean;
      storage_paths: string[];
      logo_path: string | null;
    }>("admin_delete_event", {
      p_event: id,
      p_confirm_code: confirmCode,
    }),
  getSettings: (id: string) =>
    must<EventSettingsRow>(
      supabase.from("event_settings").select("*").eq("event_id", id).single(),
    ),
  updateSettings: (id: string, patch: Partial<EventSettingsRow>) =>
    must(supabase.from("event_settings").update(patch).eq("event_id", id)),
  dashboard: (id: string) =>
    callRpc<Dashboard>("admin_dashboard", { p_event: id }),

  // ---------------- Familias y participantes ----------------
  listFamilies: (eventId: string) =>
    must<FamilyRow[]>(
      supabase
        .from("families")
        .select("id, event_id, label, pseudonym, eligible, is_simulated")
        .eq("event_id", eventId)
        .order("label"),
    ),
  createFamily: (eventId: string, label: string) =>
    must<FamilyRow>(
      supabase
        .from("families")
        .insert({ event_id: eventId, label: label.trim() })
        .select()
        .single(),
    ),
  renameFamily: (id: string, label: string) =>
    must(
      supabase.from("families").update({ label: label.trim() }).eq("id", id),
    ),
  deleteFamily: (id: string) =>
    must(supabase.from("families").delete().eq("id", id)),
  listParticipants: (eventId: string) =>
    must<ParticipantRowDb[]>(
      supabase
        .from("participants")
        .select(
          "id, event_id, family_id, full_name, internal_code, reveal_name_authorized",
        )
        .eq("event_id", eventId)
        .order("internal_code"),
    ),
  createParticipant: (row: Omit<ParticipantRowDb, "id">) =>
    must<ParticipantRowDb>(
      supabase.from("participants").insert(row).select().single(),
    ),
  updateParticipant: (
    id: string,
    patch: Partial<Omit<ParticipantRowDb, "id" | "event_id">>,
  ) => must(supabase.from("participants").update(patch).eq("id", id)),
  deleteParticipant: (id: string) =>
    must(supabase.from("participants").delete().eq("id", id)),

  /** Importa filas CSV creando las familias que no existan. */
  importParticipants: async (eventId: string, rows: ParticipantRow[]) => {
    const families = await adminApi.listFamilies(eventId);
    const byLabel = new Map(families.map((f) => [f.label.toLowerCase(), f.id]));
    const newLabels = [
      ...new Set(rows.map((r) => r.family_label).filter(Boolean)),
    ].filter((l) => !byLabel.has(l.toLowerCase()));
    if (newLabels.length) {
      const created = await must<FamilyRow[]>(
        supabase
          .from("families")
          .insert(newLabels.map((label) => ({ event_id: eventId, label })))
          .select(),
      );
      for (const f of created) byLabel.set(f.label.toLowerCase(), f.id);
    }
    const payload = rows.map((r) => ({
      event_id: eventId,
      full_name: r.full_name,
      internal_code: r.internal_code,
      reveal_name_authorized: r.reveal_name_authorized,
      family_id: r.family_label
        ? (byLabel.get(r.family_label.toLowerCase()) ?? null)
        : null,
    }));
    await must(
      supabase
        .from("participants")
        .upsert(payload, { onConflict: "event_id,internal_code" }),
    );
    return { participants: payload.length, familiesCreated: newLabels.length };
  },

  // ---------------- Fotografías ----------------
  listPhotos: (eventId: string) =>
    must<PhotoRow[]>(
      supabase
        .from("photos")
        .select("*")
        .eq("event_id", eventId)
        .order("created_at"),
    ),
  findPhotoByHash: (eventId: string, sha256: string) =>
    must<PhotoRow | null>(
      supabase
        .from("photos")
        .select("*")
        .eq("event_id", eventId)
        .eq("sha256", sha256)
        .maybeSingle(),
    ),
  assignPhoto: (photoId: string, participantId: string | null) =>
    must(
      supabase
        .from("photos")
        .update({ participant_id: participantId })
        .eq("id", photoId),
    ),

  // ---------------- Códigos y familias ----------------
  generateCodes: (eventId: string, mode: "missing" | "unused") =>
    callRpc<GeneratedCode[]>("admin_generate_codes", {
      p_event: eventId,
      p_mode: mode,
    }),
  transferFamily: (familyId: string) =>
    callRpc<string>("admin_transfer_family", { p_family: familyId }),
  familyStatus: (eventId: string) =>
    callRpc<FamilyStatus[]>("admin_family_status", { p_event: eventId }),

  // ---------------- Control del concurso ----------------
  overview: (eventId: string) =>
    callRpc<RoundOverview>("admin_round_overview", { p_event: eventId }),
  openLobby: (id: string) => callRpc<void>("admin_open_lobby", { p_event: id }),
  closeLobby: (id: string) =>
    callRpc<void>("admin_close_lobby", { p_event: id }),
  startContest: (id: string, familyIds: string[] | null) =>
    callRpc<{ eligible_families: number; photos: number }>(
      "admin_start_contest",
      { p_event: id, p_family_ids: familyIds },
    ),
  pause: (id: string) => callRpc<void>("admin_pause", { p_event: id }),
  resume: (id: string) => callRpc<void>("admin_resume", { p_event: id }),
  extend: (id: string) => callRpc<void>("admin_extend_round", { p_event: id }),
  closeEarly: (id: string) =>
    callRpc<void>("admin_close_round_early", { p_event: id }),
  advance: (id: string, markPending: boolean) =>
    callRpc<void>("admin_advance", {
      p_event: id,
      p_mark_pending: markPending,
    }),
  setAutoAdvance: (id: string, enabled: boolean) =>
    callRpc<void>("admin_set_auto_advance", {
      p_event: id,
      p_enabled: enabled,
    }),
  repeatRound: (id: string, roundId: string) =>
    callRpc<void>("admin_repeat_round", { p_event: id, p_round: roundId }),
  calculate: (id: string) =>
    callRpc<{ status: string; version?: number }>("admin_calculate_results", {
      p_event: id,
    }),
  startTiebreak: (id: string) =>
    callRpc<void>("admin_start_tiebreak", { p_event: id }),
  startAwards: (id: string) =>
    callRpc<void>("admin_start_awards", { p_event: id }),
  awardsNext: (id: string) =>
    callRpc<number>("admin_awards_next", { p_event: id }),
  awardsReplay: (id: string) =>
    callRpc<void>("admin_awards_replay", { p_event: id }),
  finish: (id: string) => callRpc<void>("admin_finish", { p_event: id }),

  // ---------------- Reportes ----------------
  exportResults: (id: string) =>
    callRpc<ExportResults>("admin_export_results", { p_event: id }),
  exportAudit: (id: string) =>
    callRpc<ExportAudit>("admin_export_audit", { p_event: id }),

  // ---------------- Demostración ----------------
  seedDemo: (id: string, n: number) =>
    callRpc<{ participants: number; families: number }>("admin_seed_demo", {
      p_event: id,
      p_participants: n,
    }),
  demoSetAutopilot: (id: string, on: boolean) =>
    callRpc<{ autopilot: boolean; connected: number }>(
      "admin_demo_set_autopilot",
      { p_event: id, p_on: on },
    ),
  demoActivateAll: (id: string) =>
    callRpc<number>("admin_demo_activate_all", { p_event: id }),
  demoSimulateVotes: (id: string, scenario: "random" | "tie" | "low") =>
    callRpc<number>("admin_demo_simulate_votes", {
      p_event: id,
      p_scenario: scenario,
    }),
  resetDemo: (id: string) => callRpc<void>("admin_reset_demo", { p_event: id }),
};

export interface ExportResultRow {
  position: number;
  photo_id: string;
  public_code: string;
  participant_id: string | null;
  participant_name: string | null;
  participant_code: string | null;
  valid_votes: number;
  eligible_voters: number | null;
  total_points: number;
  average_exact: string | null;
  average_decimal: string | null;
  average_display: string | null;
  counts: [number, number, number, number, number];
  tiebreak: { votes: number; points: number } | null;
  draw_position: number | null;
  criterion: string;
  closed_at: string | null;
}

export interface ExportResults {
  version: number;
  sha256: string;
  locked_at: string;
  rows: ExportResultRow[];
}

export interface ExportAudit {
  votes: {
    server_ts: string;
    pseudonym: string;
    public_code: string | null;
    round_seq: number | null;
    round_kind: string | null;
    action: string;
    old_score: number | null;
    new_score: number | null;
    reason: string | null;
  }[];
  actions: {
    created_at: string;
    actor_type: string;
    actor_id: string | null;
    action: string;
    details: unknown;
  }[];
}
