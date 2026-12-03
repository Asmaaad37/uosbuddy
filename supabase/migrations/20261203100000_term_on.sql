-- Launch fix 10: the term for a given day, split out of current_term() so the boundaries
-- (first and last day of each term) can be tested. current_term() behaves exactly as before.
-- Terms: Fall Sep–Jan, Spring Feb–Jun, Summer Jul–Aug.
create or replace function public.term_on(p_day date) returns text
language sql immutable set search_path = '' as $$
  select case
    when extract(month from p_day) = 1 then (extract(year from p_day)::int - 1) || '-fall'
    when extract(month from p_day) between 2 and 6 then extract(year from p_day)::int || '-spring'
    when extract(month from p_day) between 7 and 8 then extract(year from p_day)::int || '-summer'
    else extract(year from p_day)::int || '-fall'
  end;
$$;

-- Today in Pakistan, so the term changes at midnight Pakistan time, not UTC.
create or replace function public.current_term() returns text
language sql stable set search_path = '' as $$
  select public.term_on((now() at time zone 'Asia/Karachi')::date);
$$;
