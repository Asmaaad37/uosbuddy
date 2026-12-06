-- Launch fix 8 follow-up: live_entries() computes its inputs once per call. A department's
-- timetable for this week only replaces its usual one; other weeks and departments don't.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

create schema tests;
create table tests.u (name text primary key, id uuid not null default gen_random_uuid());
insert into tests.u (name) values ('Admin'), ('Student'), ('Unverified');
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
create function tests.titles() returns text language sql as $$
  select tests.as('Student', $q$select string_agg(course_title, ',' order by course_title)
                               from public.live_entries()$q$);
$$;
-- A copy of the published CS class, in another department and/or for one week only.
create function tests.copy(p_title text, p_department uuid, p_week date) returns void
language sql as $$
  insert into public.timetable_entries (import_id, department_id, term, week_of, class_group_id,
    course_title, room_label, day, start_min, end_min, live)
  select import_id, p_department, term, p_week, class_group_id, p_title, room_label, 2, 600, 690, true
  from public.timetable_entries where course_title = 'Usual class' and live;
$$;
grant usage on schema tests to authenticated;
grant select on tests.u to authenticated;
grant execute on all functions in schema tests to authenticated;

insert into public.academic_terms (code, university_id, name)
select public.current_term(), id, 'Current term' from public.universities where slug = 'uos'
on conflict (code) do nothing;

insert into auth.users (id, email, email_confirmed_at, aud, role)
select id, lower(name) || '-le440@example.com', now(), 'authenticated', 'authenticated' from tests.u;
update public.profiles p set
  verification_status = case when u.name = 'Unverified' then 'unverified'::public.verification_status
                             else 'verified'::public.verification_status end,
  onboarding_step = 4,
  university_id = (select university_id from public.departments where short_code = 'CS'),
  department_id = (select id from public.departments where short_code = 'CS'),
  role = case when u.name = 'Admin' then 'admin'::public.user_role else p.role end
from tests.u u where p.id = u.id;

select tests.as('Admin', format('select public.publish_import(public.stage_import(%L, %L, null, %L, null, %L, null, %L))::text',
  (select id from public.departments where short_code = 'CS'), public.current_term(), 'json', 'test',
  jsonb_build_array(jsonb_build_object(
    'program_id', (select p.id from public.programs p join public.departments d on d.id = p.department_id
                   where d.short_code = 'CS' and p.name = 'BS in Computer Science'),
    'intake_year', 2024, 'intake_term', 'fall', 'section', 'REG', 'course_code', 'CSCC-4401',
    'course_title', 'Usual class', 'teacher_name', 'Dr. Ayesha Kausar', 'building_code', 'MAB',
    'room_code', 'CR-160', 'room_label', 'MAB CR-160', 'day', 0, 'start_min', 480, 'end_min', 570)))));

-- Another department of the same university, with its usual timetable.
select tests.copy('Other department class',
  (select d.id from public.departments d
   where d.university_id = (select university_id from public.departments where short_code = 'CS')
     and d.short_code <> 'CS' order by d.short_code limit 1),
  null);

select is(tests.titles(), 'Other department class,Usual class',
  'a verified student sees every department''s usual timetable');

select tests.copy('Last week only', (select id from public.departments where short_code = 'CS'),
  public.this_week() - 7);
select is(tests.titles(), 'Other department class,Usual class',
  'a timetable for another week changes nothing');

select tests.copy('This week only', (select id from public.departments where short_code = 'CS'),
  public.this_week());
select is(tests.titles(), 'Other department class,This week only',
  'this week''s timetable replaces that department''s usual one, and only that department''s');

select is(tests.as('Unverified', 'select count(*)::text from public.live_entries()'), '0',
  'an unverified student sees nothing');

insert into public.timetable_settings (user_id, class_group_id)
select tests.uid('Student'), class_group_id from public.timetable_entries
where course_title = 'Usual class';
select is(tests.as('Student', $$select string_agg(c->>'course_title', ',' order by c->>'course_title')
                                from jsonb_array_elements(public.my_timetable()->'classes') c$$),
  'Other department class,This week only',
  'my_timetable shows the section''s classes for this week');

select * from finish();
rollback;
