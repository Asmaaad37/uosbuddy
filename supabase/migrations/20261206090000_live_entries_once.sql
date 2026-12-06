-- Launch fix 8 follow-up: live_entries() capped Explore and Timetable at about 12 calls a second
-- under load. As one SQL statement it re-ran is_verified(), current_term(), this_week() and
-- my_university_id(), plus a search of all entries for a week-specific timetable, for every
-- class in the university. Now each of those runs once per call. Same rows as before.

create or replace function public.live_entries() returns setof public.timetable_entries
language plpgsql stable security definer set search_path = '' as $$
declare
  v_term text;
  v_week date;
  v_university uuid;
begin
  if not public.is_verified() then
    return;
  end if;
  v_term := public.current_term();
  v_week := public.this_week();
  v_university := public.my_university_id();

  return query
  with depts as (
    select d.id from public.departments d where d.university_id = v_university
  ), weekly as (
    -- Departments that published a timetable for this week only: it replaces their usual one.
    select distinct a.department_id from public.timetable_entries a
    where a.live and a.term = v_term and a.week_of = v_week
      and a.department_id in (select id from depts)
  )
  select e.* from public.timetable_entries e
  where e.live and e.term = v_term
    and e.department_id in (select id from depts)
    and (e.week_of = v_week
         or (e.week_of is null
             and not exists (select 1 from weekly w where w.department_id = e.department_id)));
end;
$$;
