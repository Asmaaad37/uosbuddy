-- Launch fix 9: editors close rooms and fix their type; the cached campus data carries the
-- closure and when the timetable was last published.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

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
select id, lower(name) || '-p420@example.com', now(), 'authenticated', 'authenticated' from tests.u;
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

create function tests.room() returns uuid language sql stable as $$
  select room_id from public.timetable_entries where course_title = 'Data Structures' and live limit 1;
$$;
create function tests.campus_room() returns jsonb language sql stable as $$
  select r from jsonb_array_elements(public.campus_timetable(
    (select university_id from public.departments where short_code = 'CS')) -> 'rooms') r
  where (r->>'id')::uuid = tests.room();
$$;
grant execute on all functions in schema tests to authenticated;

select lives_ok(format('select tests.as(%L, %L)', 'Admin',
  format('select public.update_room(%L, %L, %L, %L)::text', tests.room(), 'hall',
         (current_date + 3)::text, 'Exams this week')),
  'an admin closes a room and makes it an exam hall');
select is(tests.campus_room()->>'closed_until', (current_date + 3)::text, 'the closure is in the cached data');
select is(tests.campus_room()->>'kind', 'hall', 'and so is the new type');
select is(tests.campus_room()->>'closed_note', 'Exams this week', 'with the note');

select throws_ok(format('select tests.as(%L, %L)', 'Ali',
  format('select public.update_room(%L, %L)::text', tests.room(), 'lecture')),
  '42501', null, 'students cannot change rooms');

select lives_ok(format('select tests.as(%L, %L)', 'Admin',
  format('select public.update_room(%L, %L)::text', tests.room(), 'lecture')),
  'reopening clears the closure');

select ok(public.campus_timetable(
    (select university_id from public.departments where short_code = 'CS'))->>'updated_at' is not null,
  'the cached data says when the timetable was last published');

select * from finish();
rollback;
