-- Launch fix 6: campus_timetable() (cached by the app) returns exactly what the per-student
-- functions return, and only the server can call it.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

create schema tests;
create table tests.u (name text primary key, id uuid not null default gen_random_uuid());
insert into tests.u (name) values ('Admin'), ('Ali'), ('Sara'), ('Newbie');
create function tests.uid(p_name text) returns uuid language sql stable as $$
  select id from tests.u where name = p_name;
$$;
create function tests.as(p_name text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', tests.uid(p_name), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  return v;
end $$;
grant usage on schema tests to authenticated;
grant select on tests.u to authenticated;
grant execute on all functions in schema tests to authenticated;

insert into public.academic_terms (code, university_id, name)
select public.current_term(), id, 'Current term' from public.universities where slug = 'uos'
on conflict (code) do nothing;
insert into auth.users (id, email, email_confirmed_at, aud, role)
select id, lower(name) || '-p410@example.com', now(), 'authenticated', 'authenticated' from tests.u;
update public.profiles p set
  verification_status = case when u.name = 'Newbie' then p.verification_status
                             else 'verified'::public.verification_status end,
  onboarding_step = 4,
  university_id = (select university_id from public.departments where short_code = 'CS'),
  department_id = (select id from public.departments where short_code = 'CS'),
  role = case when u.name = 'Admin' then 'admin'::public.user_role else p.role end
from tests.u u where p.id = u.id;

-- One published class.
select tests.as('Admin', format(
  'select public.publish_import(public.stage_import(%L, %L, null, %L, null, %L, null, %L))::text',
  (select id from public.departments where short_code = 'CS'), public.current_term(), 'json', 'test',
  jsonb_build_array(jsonb_build_object(
    'program_id', (select id from public.programs where name = 'BS in Computer Science'),
    'intake_year', 2024, 'section', 'REG', 'course_code', 'CSCC-2001', 'course_title', 'Data Structures',
    'teacher_name', 'Dr. Test Teacher', 'building_code', 'MAB', 'room_code', 'CR-160',
    'room_label', 'MAB CR-160', 'day', 0, 'start_min', 630, 'end_min', 720))));

create function tests.campus(p_key text) returns int language sql stable as $$
  select jsonb_array_length(public.campus_timetable(
    (select university_id from public.departments where short_code = 'CS')) -> p_key);
$$;

select is(tests.campus('groups')::text,
  tests.as('Ali', 'select count(*)::text from public.timetable_groups()'), 'same sections');
select is(tests.campus('teachers')::text,
  tests.as('Ali', 'select count(*)::text from public.timetable_teachers()'), 'same teachers');
select is(tests.campus('rooms')::text,
  tests.as('Ali', 'select count(*)::text from public.timetable_rooms()'), 'same rooms');
select is(tests.campus('busy')::text,
  tests.as('Ali', 'select count(*)::text from public.live_entries() where room_id is not null'),
  'same busy times');
select ok(tests.campus('busy') >= 1, 'the published class is there');
select is(has_function_privilege('authenticated', 'public.campus_timetable(uuid)', 'execute'), false,
          'students cannot call it directly');

select * from finish();
rollback;
