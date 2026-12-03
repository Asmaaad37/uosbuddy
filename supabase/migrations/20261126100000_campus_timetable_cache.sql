-- Launch fix 6: the parts of the timetable that are the same for every student in a university
-- (sections, teachers, rooms, and when each room is busy) in one call, for the app to cache per
-- university, term and week. The app clears its cache when a timetable is published, discarded
-- or restored. Only the server (service role) may call it; it mirrors timetable_groups(),
-- timetable_teachers(), timetable_rooms() and live_entries(), which stay as they are.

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
               'building', b.code, 'floor', r.floor, 'kind', r.kind)
             order by b.code nulls last, r.code)
      from public.rooms r left join public.buildings b on b.id = r.building_id
      where r.university_id = p_university
    ), '[]'),
    'busy', coalesce((
      select jsonb_agg(jsonb_build_object('room_id', e.room_id, 'day', e.day,
               'start_min', e.start_min, 'end_min', e.end_min))
      from live e where e.room_id is not null
    ), '[]')
  );
$$;

revoke all on function public.campus_timetable(uuid) from public, anon, authenticated;
grant execute on function public.campus_timetable(uuid) to service_role;
