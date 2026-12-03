-- Launch fix 10: term boundaries, and re-publishing an unchanged timetable sends no alerts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Terms change on the first day of Feb, Jul and Sep; January still belongs to last year's fall.
select is(public.term_on('2026-09-01'), '2026-fall', 'fall starts on 1 September');
select is(public.term_on('2027-01-31'), '2026-fall', 'and its last day is 31 January');
select is(public.term_on('2027-02-01'), '2027-spring', 'spring starts on 1 February');
select is(public.term_on('2027-06-30'), '2027-spring', 'and ends on 30 June');
select is(public.term_on('2027-07-01'), '2027-summer', 'summer starts on 1 July');
select is(public.term_on('2027-08-31'), '2027-summer', 'and ends on 31 August');
select is(public.current_term(), public.term_on((now() at time zone 'Asia/Karachi')::date),
  'the current term follows today''s date in Pakistan');

create schema tests;
create table tests.u (name text primary key, id uuid not null default gen_random_uuid());
insert into tests.u (name) values ('Admin'), ('Student'), ('Follower');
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
create function tests.season() returns text language sql stable as $$
  select split_part(public.current_term(), '-', 2);
$$;
create function tests.row(p_code text, p_title text, p_room text, p_day int) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'program_id', (select p.id from public.programs p join public.departments d on d.id = p.department_id
                   where d.short_code = 'CS' and p.name = 'BS in Computer Science'),
    'intake_year', 2024, 'intake_term', 'fall', 'section', 'REG', 'course_code', p_code,
    'course_title', p_title, 'teacher_name', 'Dr. Ayesha Kausar', 'building_code', 'MAB',
    'room_code', p_room, 'room_label', 'MAB ' || p_room, 'day', p_day, 'start_min', 480, 'end_min', 570);
$$;
create function tests.publish(p_rows jsonb) returns text language sql as $$
  select tests.as('Admin', format(
    'select public.publish_import(public.stage_import(%L, %L, null, %L, null, %L, null, %L))::text',
    (select id from public.departments where short_code = 'CS'), public.current_term(), 'json', 'test', p_rows));
$$;
create function tests.changed(p_name text) returns int language sql stable as $$
  select count(*)::int from public.notifications
  where user_id = tests.uid(p_name) and type = 'timetable.changed';
$$;
grant usage on schema tests to authenticated;
grant select on tests.u to authenticated;
grant execute on all functions in schema tests to authenticated;

insert into public.academic_terms (code, university_id, name)
select public.current_term(), id, 'Current term' from public.universities where slug = 'uos'
on conflict (code) do nothing;
insert into auth.users (id, email, email_confirmed_at, aud, role)
select id, lower(name) || '-p430@example.com', now(), 'authenticated', 'authenticated' from tests.u;
-- The Student is in the fall 2024 batch (semester 5 in a fall term, 6 in spring).
update public.profiles p set
  verification_status = 'verified',
  onboarding_step = 4,
  university_id = (select university_id from public.departments where short_code = 'CS'),
  department_id = (select id from public.departments where short_code = 'CS'),
  program_id = (select id from public.programs where name = 'BS in Computer Science'),
  batch_year = case u.name when 'Follower' then 2023 else 2024 end, section = 'REG',
  semester = case tests.season() when 'spring' then 6 else 5 end,
  role = case when u.name = 'Admin' then 'admin'::public.user_role else p.role end
from tests.u u where p.id = u.id;

select tests.publish(jsonb_build_array(
  tests.row('CSCC-3401', 'Databases', 'CR-160', 0),
  tests.row('CSCC-3402', 'Networks', 'CR-161', 1)));
select tests.as('Follower', format(
  'insert into public.timetable_follows (class_group_id, course_id) values (%L, %L) returning id::text',
  (select id from public.class_groups where intake_term = 'fall' and intake_year = 2024 limit 1),
  (select id from public.courses where code = 'CSCC-3401')));

-- The same file again (changes cleared first, so only this import's are counted).
delete from public.timetable_changes;
select tests.publish(jsonb_build_array(
  tests.row('CSCC-3401', 'Databases', 'CR-160', 0),
  tests.row('CSCC-3402', 'Networks', 'CR-161', 1)));
select is((select count(*)::int from public.timetable_changes), 0,
  'an unchanged re-import records no changes');
select is(tests.changed('Student'), 0, 'and the batch gets no change alert');
select is(tests.changed('Follower'), 0, 'nor does anyone following one of its classes');

-- A real change afterwards still alerts, once (no alerts in summer, when there are no classes).
select tests.publish(jsonb_build_array(
  tests.row('CSCC-3401', 'Databases', 'CR-165', 0),
  tests.row('CSCC-3402', 'Networks', 'CR-161', 1)));
select is(tests.changed('Student'), case tests.season() when 'summer' then 0 else 1 end,
  'a real change after it alerts the batch once');
select is(tests.changed('Follower'), case tests.season() when 'summer' then 0 else 1 end,
  'and the follower once');

select * from finish();
rollback;
