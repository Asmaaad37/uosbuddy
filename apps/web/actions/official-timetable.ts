"use server";

import { revalidateTag } from "next/cache";
import { z } from "zod";
import { TIMETABLE_TAG } from "@/lib/timetable/campus.server";
import { fail, friendly, session } from "@/lib/action-helpers.server";
import type { ActionResult } from "./onboarding";

const id = z.uuid();

/**
 * Phase 11.1: a data editor reviews a staged timetable import, then publishes, discards or
 * restores. Every step is checked and audited in the database (is_data_editor).
 */
async function call(
  fn: "publish_import" | "discard_import" | "revert_import",
  importId: string,
  fallback: string,
): Promise<ActionResult> {
  if (!id.safeParse(importId).success) return fail("Import not found");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { error } = await s.supabase.rpc(fn, { p_import: importId });
  if (error) return fail(friendly(error, fallback));
  // Students see the new timetable at once (launch fix 6).
  revalidateTag(TIMETABLE_TAG);
  return { ok: true, data: undefined };
}

export async function publishImport(importId: string) {
  return call("publish_import", importId, "Couldn't publish. Try again.");
}

export async function discardImport(importId: string) {
  return call("discard_import", importId, "Couldn't discard. Try again.");
}

/** Republishes a copy of an earlier import, so the change history stays honest. */
export async function restoreImport(importId: string) {
  return call("revert_import", importId, "Couldn't restore. Try again.");
}

export async function excludeEntry(entryId: string, excluded: boolean): Promise<ActionResult> {
  if (!id.safeParse(entryId).success) return fail("Class not found");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { error } = await s.supabase.rpc("exclude_entry", {
    p_entry: entryId,
    p_excluded: excluded,
  });
  if (error) return fail(friendly(error, "Couldn't change that class. Try again."));
  return { ok: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Phase 11.2: a student's week. Checked in the database (verified students only).
// ---------------------------------------------------------------------------

/** "My section is different": choose a class group, or null to go back to the profile. */
export async function setMyClassGroup(groupId: string | null): Promise<ActionResult> {
  if (groupId !== null && !id.safeParse(groupId).success) return fail("Choose a section");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { error } = await s.supabase.rpc("set_my_class_group", {
    // null = match my profile again; the generated types don't mark it nullable.
    p_group: groupId as string,
  });
  if (error) return fail(friendly(error, "Couldn't change your section. Try again."));
  return { ok: true, data: undefined };
}

/** The courses a section has this term, for "Add a class from another section". */
export async function sectionCourses(
  groupId: string,
): Promise<ActionResult<{ course_id: string; title: string; code: string | null }[]>> {
  if (!id.safeParse(groupId).success) return fail("Choose a section");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { data, error } = await s.supabase
    .from("timetable_live")
    .select("course_id, course_title, course_code")
    .eq("class_group_id", groupId)
    .not("course_id", "is", null);
  if (error) return fail("Couldn't load that section. Try again.");
  const seen = new Map<string, { course_id: string; title: string; code: string | null }>();
  for (const c of data ?? []) {
    if (c.course_id && !seen.has(c.course_id)) {
      seen.set(c.course_id, {
        course_id: c.course_id,
        title: c.course_title ?? "",
        code: c.course_code,
      });
    }
  }
  return {
    ok: true,
    data: [...seen.values()].sort((a, b) => a.title.localeCompare(b.title)),
  };
}

/** Follow one course in another section (a repeat course or an elective). */
export async function followClass(groupId: string, courseId: string): Promise<ActionResult> {
  if (!id.safeParse(groupId).success || !id.safeParse(courseId).success) {
    return fail("Choose a class");
  }
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { error } = await s.supabase
    .from("timetable_follows")
    .insert({ class_group_id: groupId, course_id: courseId });
  if (error && error.code !== "23505") return fail("Couldn't add that class. Try again.");
  return { ok: true, data: undefined };
}

export async function unfollowClass(followId: string): Promise<ActionResult> {
  if (!id.safeParse(followId).success) return fail("Class not found");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { error } = await s.supabase.from("timetable_follows").delete().eq("id", followId);
  if (error) return fail("Couldn't remove that class. Try again.");
  return { ok: true, data: undefined };
}

const reportSchema = z
  .object({
    entryId: id.optional(),
    roomId: id.optional(),
    kind: z.enum(["room", "time", "teacher", "cancelled", "closed", "other"]),
    note: z.string().trim().max(300).optional(),
  })
  .refine((r) => r.entryId || r.roomId);

/** Launch fix 4: a student reports wrong info on a class or a room, for the editors. */
export async function reportTimetable(input: z.input<typeof reportSchema>): Promise<ActionResult> {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return fail("Choose what's wrong");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { entryId, roomId, kind, note } = parsed.data;
  // One of the two is null; the generated types don't know uuid arguments can be null.
  const none = null as unknown as string;
  const { error } = await s.supabase.rpc("report_timetable", {
    p_entry: entryId ?? none,
    p_room: roomId ?? none,
    p_kind: kind,
    p_note: note || undefined,
  });
  if (error) return fail(friendly(error, "Couldn't send. Try again."));
  return { ok: true, data: undefined };
}

/** Launch fix 4: an editor closes every open report about one class or room. */
export async function resolveTimetableReport(
  reportId: string,
  status: "fixed" | "dismissed",
): Promise<ActionResult> {
  if (!id.safeParse(reportId).success) return fail("Report not found");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { error } = await s.supabase.rpc("resolve_timetable_report", {
    p_report: reportId,
    p_status: status,
  });
  if (error) return fail(friendly(error, "Couldn't update. Try again."));
  return { ok: true, data: undefined };
}

const roomSchema = z.object({
  roomId: id,
  kind: z.enum(["lecture", "lab", "hall", "online", "office", "other"]),
  closedUntil: z.iso.date().nullable(),
  note: z.string().trim().max(120).optional(),
});

/** Launch fix 9: an editor fixes a room's type or closes it until a date. */
export async function updateRoom(input: z.input<typeof roomSchema>): Promise<ActionResult> {
  const parsed = roomSchema.safeParse(input);
  if (!parsed.success) return fail("Check the room and date");
  const s = await session();
  if (!s) return fail("Your session expired. Log in again.");
  const { roomId, kind, closedUntil, note } = parsed.data;
  // The generated types don't know a date argument can be null.
  const none = null as unknown as string;
  const { error } = await s.supabase.rpc("update_room", {
    p_room: roomId,
    p_kind: kind,
    p_closed_until: closedUntil ?? none,
    p_note: note || undefined,
  });
  if (error) return fail(friendly(error, "Couldn't save the room. Try again."));
  revalidateTag(TIMETABLE_TAG);
  return { ok: true, data: undefined };
}
