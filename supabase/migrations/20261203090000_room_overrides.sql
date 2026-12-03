-- Launch fix 9: room overrides and "Last updated".
-- * Timetable editors can mark a room closed until a date (maintenance, an exam hall in use)
--   with a short note, or correct its type (lab, hall, office…). The room finder leaves closed
--   rooms out until the day after closed_until, and never lists offices or online rooms.
-- * campus_timetable() also returns each room's closure and when the timetable was last
--   published, for "Updated <date>" on the Rooms tab, Lookup and the section/teacher/room pages.

alter table public.rooms
  add column closed_until date,
  add column closed_note text check (char_length(closed_note) <= 120);

-- Admins, or the room's department timetable editors. Audited.
create or replace function public.update_room(
  p_room uuid, p_kind public.room_kind, p_closed_until date default null, p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_before public.rooms;
begin
  select * into v_before from public.rooms where id = p_room;
  if not found then
    raise exception 'Room not found' using errcode = 'P0002';
  end if;
  if not (public.is_admin()
          or (v_before.department_id is not null
              and public.is_data_editor(v_before.department_id, 'timetable'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.rooms set kind = p_kind, closed_until = p_closed_until,
         closed_note = case when p_closed_until is null then null
                            else nullif(left(trim(p_note), 120), '') end
  where id = p_room;
  insert into public.audit_log (actor_id, action, target_type, target_id, before, after)
  values (auth.uid(), 'room.update', 'room', p_room,
          jsonb_build_object('kind', v_before.kind, 'closed_until', v_before.closed_until),
          jsonb_build_object('kind', p_kind, 'closed_until', p_closed_until));
end;
$$;
revoke all on function public.update_room(uuid, public.room_kind, date, text) from public, anon;
grant execute on function public.update_room(uuid, public.room_kind, date, text)
  to authenticated, service_role;

create or replace function public.campus_timetable(p_university uuid)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with live as (
    select e.* from public.timetable_entries e
    join public.departments d on d.id = e.department_id
    where e.live and e.term = public.current_term() and d.university_id = p_university
      and (e.week_of = public.this_week()
           or (e.week_of is null and not exists (
                 select 1 from public.timetable_entries a
                 where a.live and a.department_id = e.department_id and a.term = e.term
                   and a.week_of = public.this_week())))
  )
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'label', g.label,
               'department_id', g.department_id, 'program_id', g.program_id,
               'intake_year', g.intake_year, 'intake_term', g.intake_term, 'section', g.section)
             order by g.label)
      from public.class_groups g
      join public.departments d on d.id = g.department_id
      where d.university_id = p_university
        and exists (select 1 from public.timetable_entries e
                    where e.class_group_id = g.id and e.live and e.term = public.current_term())
    ), '[]'),
    'teachers', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'department', x.department)
             order by x.name)
      from (select distinct t.id, t.name, d.short_code as department
            from live e
            join public.teachers t on t.id = e.teacher_id
            left join public.departments d on d.id = t.department_id) x
    ), '[]'),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'label', coalesce(b.code || ' ', '') || r.code,
               'building', b.code, 'floor', r.floor, 'kind', r.kind,
               'closed_until', r.closed_until, 'closed_note', r.closed_note)
             order by b.code nulls last, r.code)
      from public.rooms r left join public.buildings b on b.id = r.building_id
      where r.university_id = p_university
    ), '[]'),
    'updated_at', (
      select max(i.published_at) from public.timetable_imports i
      join public.departments d on d.id = i.department_id
      where d.university_id = p_university and i.status = 'published'
        and i.term = public.current_term()
    ),
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('room_id', e.room_id, 'day', e.day,
               'start_min', e.start_min, 'end_min', e.end_min))
      from live e where e.room_id is not null
    ), '[]')
  );
$$;

