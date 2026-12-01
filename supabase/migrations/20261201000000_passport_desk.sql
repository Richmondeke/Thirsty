-- =====================================================================
-- THIRSTYNALIA — Passport Desk (RSVP + passports + event stamps)
-- Self-contained: safe to run once in the Supabase SQL editor, and safe
-- to re-run. Includes the RSVP table from 20261130000000 if it is missing.
-- Additive only: never drops or rewrites existing tables. Runs as one
-- transaction, so if anything differs in the live schema nothing changes.
-- =====================================================================
begin;

-- ---------- 1. RSVP list (kept as the single list of who RSVP'd) ----------
create table if not exists public.rsvps (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(full_name) between 1 and 80),
  email text not null check (email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(email) <= 120),
  phone text not null check (char_length(phone) between 5 and 25),
  instagram text check (char_length(instagram) <= 40),
  city text check (char_length(city) <= 40),
  event text not null default 'THIRSTYNALIA 2026' check (char_length(event) <= 40),
  source text not null default 'website' check (char_length(source) <= 20),
  status text not null default 'RSVP' check (status in ('RSVP', 'PAID', 'CHECKED_IN', 'CANCELLED')),
  created_at timestamptz not null default now()
);
alter table public.rsvps add column if not exists user_id uuid references auth.users on delete set null;
create unique index if not exists rsvps_event_email_key on public.rsvps (event, lower(email));
alter table public.rsvps enable row level security;

drop policy if exists "Anyone can RSVP" on public.rsvps;
create policy "Anyone can RSVP" on public.rsvps
  for insert to anon, authenticated with check (status = 'RSVP');

create or replace function public.tn_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (auth.jwt() ->> 'email') = 'richmond@guava.earth'
    or exists (select 1 from public.profiles p where p.id = auth.uid() and (p.socials ->> 'role') = 'admin'),
    false);
$$;

drop policy if exists "Admins can read RSVPs" on public.rsvps;
create policy "Admins can read RSVPs" on public.rsvps for select to authenticated using (public.tn_is_admin());
drop policy if exists "Admins can update RSVPs" on public.rsvps;
create policy "Admins can update RSVPs" on public.rsvps for update to authenticated using (public.tn_is_admin());
grant insert on public.rsvps to anon, authenticated;
grant select, update on public.rsvps to authenticated;

-- ---------- 2. Events (one row per edition = one passport stamp) ----------
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  short_name text,
  starts_on date not null,
  venue text,
  city text default 'LAGOS',
  stamp_color text default '#d80911',
  is_current boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.events enable row level security;
drop policy if exists "Events are public" on public.events;
create policy "Events are public" on public.events for select to anon, authenticated using (true);
grant select on public.events to anon, authenticated;

insert into public.events (slug, name, short_name, starts_on, venue, city, stamp_color, is_current)
values ('thirstynalia-2026', 'THIRSTYNALIA LAGOS 2026', '9TH ANNIVERSARY', '2026-12-23', 'La Madisson Event Center, Lekki', 'LAGOS', '#d80911', true)
on conflict (slug) do update set name = excluded.name, short_name = excluded.short_name, starts_on = excluded.starts_on,
  venue = excluded.venue, is_current = true;
update public.events set is_current = false where slug <> 'thirstynalia-2026';

-- Past editions. Every legacy ticket carries the default date 2026-06-14, so editions are
-- told apart by when the ticket was created (two clear sign-up waves in the data).
insert into public.events (slug, name, short_name, starts_on, venue, city, stamp_color) values
  ('thirstyclub999-launch', 'THIRSTYCLUB999 LAUNCH', 'LAUNCH', '2026-06-14', null, 'LAGOS', '#1f4fa8'),
  ('thirstyclub-unrlsd', 'THIRSTYCLUB × UNRLSD', 'UNRLSD', '2026-08-15', null, 'ABUJA', '#141210')
on conflict (slug) do nothing;

-- ---------- 3. Attendance (stamps) ----------
create table if not exists public.event_attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  status text not null default 'RSVP' check (status in ('RSVP', 'CONFIRMED', 'VIP', 'PAID', 'CHECKED_IN', 'CANCELLED')),
  source text not null default 'website',
  created_at timestamptz not null default now(),
  unique (user_id, event_id)
);
alter table public.event_attendance enable row level security;
drop policy if exists "Members read own stamps" on public.event_attendance;
create policy "Members read own stamps" on public.event_attendance for select to authenticated
  using (user_id = auth.uid() or public.tn_is_admin());
drop policy if exists "Admins manage stamps" on public.event_attendance;
create policy "Admins manage stamps" on public.event_attendance for all to authenticated
  using (public.tn_is_admin()) with check (public.tn_is_admin());
grant select on public.event_attendance to authenticated;

-- Backfill stamps from legacy tickets: launch window (to 14 Jun) and UNRLSD window (15 Jun – 16 Aug).
-- Best status per member per edition: VIP > ACTIVE (confirmed) > PENDING (RSVP).
insert into public.event_attendance (user_id, event_id, status, source, created_at)
select x.user_id, e.id, x.status, 'backfill', x.first_at
from (
  select t.user_id,
    case when t.created_at < timestamptz '2026-06-15 00:00+01' then 'thirstyclub999-launch' else 'thirstyclub-unrlsd' end as slug,
    case max(case upper(t.status) when 'VIP' then 3 when 'ACTIVE' then 2 else 1 end)
      when 3 then 'VIP' when 2 then 'CONFIRMED' else 'RSVP' end as status,
    min(t.created_at) as first_at
  from public.tickets t
  where t.created_at < timestamptz '2026-08-17 00:00+01'
  group by 1, 2
) x
join public.events e on e.slug = x.slug
on conflict (user_id, event_id) do nothing;

-- New sign-ups: their auto ticket belongs to this edition, not the June default
alter table public.tickets alter column event_date set default date '2026-12-23';

-- ---------- 4. Passport photos in Storage (instead of base64 in profiles) ----------
insert into storage.buckets (id, name, public) values ('passports', 'passports', true)
on conflict (id) do nothing;
drop policy if exists "Passport photos are public" on storage.objects;
create policy "Passport photos are public" on storage.objects for select using (bucket_id = 'passports');
drop policy if exists "Members upload own passport photo" on storage.objects;
create policy "Members upload own passport photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'passports' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Members replace own passport photo" on storage.objects;
create policy "Members replace own passport photo" on storage.objects for update to authenticated
  using (bucket_id = 'passports' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- 5. RPCs used by the site ----------

-- Is there a passport for this email / Thirsty ID?  Reveals nothing but yes/no + a masked email.
create or replace function public.passport_lookup(p_identifier text)
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
declare
  ident text := lower(trim(coalesce(p_identifier, '')));
  found_email text;
  via text;
  masked text;
  local_part text;
begin
  if char_length(ident) < 4 or char_length(ident) > 120 then
    return jsonb_build_object('found', false, 'error', 'invalid');
  end if;

  if ident ~ '^t999-?[0-9]{4}$' then
    via := 'id';
    select coalesce(p.email, u.email) into found_email
    from public.profiles p left join auth.users u on u.id = p.id
    where upper(p.thirstyclub_id) = 'T999-' || right(ident, 4)
    limit 1;
  else
    via := 'email';
    select u.email into found_email from auth.users u where lower(u.email) = ident limit 1;
    if found_email is null then
      select p.email into found_email from public.profiles p where lower(p.email) = ident limit 1;
    end if;
  end if;

  if found_email is null then
    return jsonb_build_object('found', false, 'via', via);
  end if;

  local_part := split_part(found_email, '@', 1);
  masked := left(local_part, 2) || repeat('•', greatest(char_length(local_part) - 2, 3)) || '@' || split_part(found_email, '@', 2);
  return jsonb_build_object('found', true, 'via', via, 'hint', masked);
end;
$$;
revoke all on function public.passport_lookup(text) from public;
grant execute on function public.passport_lookup(text) to anon, authenticated;

-- Everything the passport needs, for the signed-in member
create or replace function public.my_passport()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  prof jsonb;
  stamps jsonb;
  cur jsonb;
  stamped boolean;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;

  select to_jsonb(x) into prof from (
    select p.username, p.email, p.thirstyclub_id, p.avatar_url, p.socials, p.created_at
    from public.profiles p where p.id = uid
  ) x;

  select coalesce(jsonb_agg(s order by s.starts_on), '[]'::jsonb) into stamps from (
    select e.slug, e.name, e.short_name, e.starts_on, e.venue, e.city, e.stamp_color, a.status, a.created_at as stamped_at
    from public.event_attendance a join public.events e on e.id = a.event_id
    where a.user_id = uid and a.status <> 'CANCELLED'
  ) s;

  select to_jsonb(e) into cur from (
    select slug, name, short_name, starts_on, venue, city, stamp_color from public.events where is_current limit 1
  ) e;

  select exists(
    select 1 from public.event_attendance a join public.events e on e.id = a.event_id
    where a.user_id = uid and e.is_current and a.status <> 'CANCELLED'
  ) into stamped;

  return jsonb_build_object('ok', true, 'profile', prof, 'stamps', stamps, 'current_event', cur, 'stamped_current', stamped);
end;
$$;
revoke all on function public.my_passport() from public;
grant execute on function public.my_passport() to authenticated;

-- Save passport details (name, place, photo...) for the signed-in member
create or replace function public.update_my_passport(
  p_username text default null, p_place text default null, p_gender text default null,
  p_signature text default null, p_instagram text default null, p_avatar_url text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  update public.profiles set
    username = coalesce(nullif(left(trim(p_username), 40), ''), username),
    avatar_url = coalesce(nullif(left(p_avatar_url, 500), ''), avatar_url),
    socials = coalesce(socials, '{}'::jsonb)
      || case when nullif(trim(p_place), '') is not null then jsonb_build_object('place_of_thirst', upper(left(trim(p_place), 20))) else '{}'::jsonb end
      || case when nullif(trim(p_gender), '') is not null then jsonb_build_object('gender', upper(left(trim(p_gender), 5))) else '{}'::jsonb end
      || case when nullif(trim(p_signature), '') is not null then jsonb_build_object('signature', left(trim(p_signature), 20)) else '{}'::jsonb end
      || case when nullif(trim(p_instagram), '') is not null then jsonb_build_object('instagram', left(trim(both '@' from trim(p_instagram)), 40)) else '{}'::jsonb end
  where id = uid;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.update_my_passport(text, text, text, text, text, text) from public;
grant execute on function public.update_my_passport(text, text, text, text, text, text) to authenticated;

-- Stamp the signed-in member into the current edition (= their RSVP)
create or replace function public.stamp_me_in(p_phone text default null, p_city text default null, p_instagram text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  ev public.events%rowtype;
  prof public.profiles%rowtype;
  mail text;
  already boolean;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into ev from public.events where is_current limit 1;
  if ev.id is null then return jsonb_build_object('ok', false, 'error', 'no_current_event'); end if;
  select * into prof from public.profiles where id = uid;
  mail := lower(coalesce(auth.jwt() ->> 'email', prof.email));

  select exists(select 1 from public.event_attendance where user_id = uid and event_id = ev.id) into already;

  insert into public.event_attendance (user_id, event_id, status, source)
  values (uid, ev.id, 'RSVP', 'passport')
  on conflict (user_id, event_id) do nothing;

  if mail is not null then
    insert into public.rsvps (full_name, email, phone, instagram, city, event, source, user_id)
    values (
      left(coalesce(nullif(prof.username, ''), split_part(mail, '@', 1)), 80),
      mail,
      left(coalesce(nullif(trim(p_phone), ''), 'n/a'), 25),
      nullif(left(trim(both '@' from coalesce(p_instagram, prof.socials ->> 'instagram', '')), 40), ''),
      nullif(upper(left(coalesce(p_city, prof.socials ->> 'place_of_thirst', ''), 40)), ''),
      'THIRSTYNALIA 2026', 'passport', uid)
    on conflict (event, lower(email)) do update set user_id = excluded.user_id,
      phone = case when public.rsvps.phone = 'n/a' then excluded.phone else public.rsvps.phone end;
  end if;

  return jsonb_build_object('ok', true, 'already', already, 'event', ev.name);
end;
$$;
revoke all on function public.stamp_me_in(text, text, text) from public;
grant execute on function public.stamp_me_in(text, text, text) to authenticated;

-- Link RSVPs made through the simple form to accounts that share the email
update public.rsvps r set user_id = u.id
from auth.users u where r.user_id is null and lower(u.email) = lower(r.email);

-- Lets the website detect that this setup has been run
create or replace function public.passport_desk_version() returns int language sql stable as $$ select 1 $$;
grant execute on function public.passport_desk_version() to anon, authenticated;

commit;
