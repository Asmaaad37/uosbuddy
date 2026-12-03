import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { ClassList, type ViewClass } from "@/components/timetable/class-list";
import { EmptyState } from "@/components/ui/empty-state";
import { ScreenHeader } from "@/components/ui/screen-header";
import { getSession } from "@/lib/auth/session";
import { pakistanToday } from "@/lib/calendar";
import { campusTimetable } from "@/lib/timetable/campus.server";
import { updatedLabel } from "@/lib/timetable/format";

export const metadata: Metadata = { title: "Timetable" };

const KINDS = ["section", "teacher", "room"] as const;
type Kind = (typeof KINDS)[number];
type View = { title: string; subtitle: string | null; classes: ViewClass[] };

type Props = { params: Promise<{ kind: string; id: string }> };

const EMPTY: Record<Kind, string> = {
  section: "This section has no classes this week.",
  teacher: "No classes this week.",
  room: "No classes in this room this week. It's free whenever the building is open.",
};

/** Phase 11.3: a section's, teacher's or room's week, from the published timetable. */
export default async function TimetableViewPage({ params }: Props) {
  const { kind, id } = await params;
  if (!KINDS.includes(kind as Kind) || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, user, profile } = await getSession();
  if (!user) redirect(`/login?next=/timetable/${kind}/${id}`);
  const [{ data }, { data: term }] = await Promise.all([
    supabase.rpc("timetable_view", { p_kind: kind, p_id: id }),
    supabase.rpc("current_term"),
  ]);
  const view = data as unknown as View | null;
  if (!view) notFound();
  // When it was last published, and whether an editor closed this room (launch fix 9).
  const campus =
    profile?.verification_status === "verified" && profile.university_id
      ? await campusTimetable(profile.university_id, term ?? null).catch(() => null)
      : null;
  const updated = updatedLabel(campus?.updated_at);
  const room = kind === "room" ? campus?.rooms.find((r) => r.id === id) : undefined;
  const closed = room?.closed_until && room.closed_until >= pakistanToday() ? room : null;
  const subtitle = [view.subtitle, updated && `Updated ${updated}`].filter(Boolean).join(" · ");

  return (
    <AppShell>
      <ScreenHeader
        title={view.title}
        subtitle={subtitle || undefined}
        back="/timetable?tab=lookup"
      />
      {closed && (
        <p
          role="status"
          className="rounded-card bg-tint px-4 py-3 text-subhead font-semibold text-tint-text"
        >
          Closed until {updatedLabel(`${closed.closed_until}T12:00:00+05:00`)}
          {closed.closed_note ? ` · ${closed.closed_note}` : ""}
        </p>
      )}
      {view.classes.length ? (
        <ClassList classes={view.classes} hide={kind as Kind} />
      ) : (
        <EmptyState icon={CalendarClock}>{EMPTY[kind as Kind]}</EmptyState>
      )}
    </AppShell>
  );
}
