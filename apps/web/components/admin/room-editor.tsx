"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateRoom } from "@/actions/official-timetable";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast";

type Kind = "lecture" | "lab" | "hall" | "online" | "office" | "other";
export type EditableRoom = {
  id: string;
  label: string;
  kind: Kind;
  closed_until: string | null;
  closed_note: string | null;
};

const KINDS: { value: Kind; label: string }[] = [
  { value: "lecture", label: "Lecture room" },
  { value: "lab", label: "Lab" },
  { value: "hall", label: "Hall (exams, events)" },
  { value: "office", label: "Office (not for studying)" },
  { value: "online", label: "Online (not a place)" },
  { value: "other", label: "Other" },
];

/**
 * Launch fix 9: close a room until a date (maintenance, an exam hall in use) or fix its type.
 * The room finder leaves closed rooms, offices and online rooms out.
 */
export function RoomEditor({ rooms, today }: { rooms: EditableRoom[]; today: string }) {
  const uid = useId();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [roomId, setRoomId] = useState("");
  const room = rooms.find((r) => r.id === roomId);
  const [kind, setKind] = useState<Kind>("lecture");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const closedNow = rooms.filter((r) => r.closed_until && r.closed_until >= today);

  function pick(id: string) {
    setRoomId(id);
    const r = rooms.find((x) => x.id === id);
    setKind(r?.kind ?? "lecture");
    setUntil(r?.closed_until && r.closed_until >= today ? r.closed_until : "");
    setNote(r?.closed_note ?? "");
  }

  const save = (input: Parameters<typeof updateRoom>[0], done: string) =>
    start(async () => {
      const r = await updateRoom(input);
      if (!r.ok) return void toast.error(r.error);
      toast.success(done);
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 rounded-card bg-surface p-4 shadow-card contrast-more:border contrast-more:border-label">
        <Field id={`${uid}-room`} label="Room">
          {(aria) => (
            <NativeSelect {...aria} value={roomId} onChange={(e) => pick(e.target.value)}>
              <option value="">Choose a room</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {room && (
          <>
            <Field id={`${uid}-kind`} label="Type">
              {(aria) => (
                <NativeSelect
                  {...aria}
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Kind)}
                >
                  {KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field id={`${uid}-until`} label="Closed until (optional)">
                {(aria) => (
                  <Input
                    {...aria}
                    type="date"
                    min={today}
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                )}
              </Field>
              <Field id={`${uid}-note`} label="Why (optional)">
                {(aria) => (
                  <Input
                    {...aria}
                    value={note}
                    maxLength={120}
                    placeholder="Exams this week"
                    disabled={!until}
                    onChange={(e) => setNote(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <Button
              variant="cta"
              block
              disabled={pending}
              onClick={() =>
                save(
                  { roomId: room.id, kind, closedUntil: until || null, note: note || undefined },
                  until ? `${room.label} closed` : `${room.label} saved`,
                )
              }
            >
              Save room
            </Button>
          </>
        )}
      </div>
      {closedNow.length > 0 && (
        <ul className="divide-y divide-sep overflow-hidden rounded-card bg-surface shadow-card contrast-more:border contrast-more:border-label">
          {closedNow.map((r) => (
            <li key={r.id} className="flex items-center gap-3 p-4">
              <span className="grid min-w-0 flex-1">
                <span className="font-semibold">{r.label}</span>
                <span className="text-sm text-sec">
                  Closed until {r.closed_until}
                  {r.closed_note ? ` · ${r.closed_note}` : ""}
                </span>
              </span>
              <Button
                size="sm"
                variant="tinted"
                disabled={pending}
                onClick={() =>
                  save({ roomId: r.id, kind: r.kind, closedUntil: null }, `${r.label} reopened`)
                }
              >
                Reopen
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
