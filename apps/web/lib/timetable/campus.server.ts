import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { pakistanMonday } from "@/lib/timetable/week";

/**
 * Launch fix 6: the parts of the timetable that every student in a university shares
 * (sections, teachers, rooms and when each room is busy), cached per university, term and week.
 * Publishing, discarding or restoring an import clears it (revalidateTag(TIMETABLE_TAG));
 * otherwise it refreshes hourly. Only call this for verified students: the cached read uses the
 * service role.
 */
export const TIMETABLE_TAG = "timetable";

export type CampusTimetable = {
  groups: {
    id: string;
    label: string;
    department_id: string;
    program_id: string | null;
    intake_year: number;
    intake_term: string | null;
    section: string;
  }[];
  teachers: { id: string; name: string; department: string | null }[];
  rooms: {
    id: string;
    label: string;
    building: string | null;
    floor: number | null;
    kind: string;
    closed_until: string | null;
    closed_note: string | null;
  }[];
  /** When a timetable for this university and term was last published (launch fix 9). */
  updated_at: string | null;
  busy: { room_id: string; day: number; start_min: number; end_min: number }[];
};

const load = unstable_cache(
  // term and week are only part of the cache key: the database works them out itself.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- cache key only
  async (university: string, _term: string, _week: string): Promise<CampusTimetable> => {
    const { data, error } = await createAdminClient().rpc("campus_timetable", {
      p_university: university,
    });
    if (error) throw error;
    return data as unknown as CampusTimetable;
  },
  ["campus-timetable"],
  { tags: [TIMETABLE_TAG], revalidate: 3600 },
);

export function campusTimetable(university: string, term: string | null) {
  return load(university, term ?? "", pakistanMonday());
}
