-- THIRSTYNALIA 2027: public RSVP list (no account needed)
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

-- One RSVP per email per event (the site shows "already in" on duplicates)
create unique index if not exists rsvps_event_email_key on public.rsvps (event, lower(email));

alter table public.rsvps enable row level security;

-- Anyone visiting the site can register...
drop policy if exists "Anyone can RSVP" on public.rsvps;
create policy "Anyone can RSVP" on public.rsvps
  for insert to anon, authenticated
  with check (status = 'RSVP');

-- ...but only admins can read or manage the list
drop policy if exists "Admins can read RSVPs" on public.rsvps;
create policy "Admins can read RSVPs" on public.rsvps
  for select to authenticated
  using (
    (auth.jwt() ->> 'email') = 'richmond@guava.earth'
    or exists (select 1 from public.profiles p where p.id = auth.uid() and (p.socials ->> 'role') = 'admin')
  );

drop policy if exists "Admins can update RSVPs" on public.rsvps;
create policy "Admins can update RSVPs" on public.rsvps
  for update to authenticated
  using (
    (auth.jwt() ->> 'email') = 'richmond@guava.earth'
    or exists (select 1 from public.profiles p where p.id = auth.uid() and (p.socials ->> 'role') = 'admin')
  );

grant insert on public.rsvps to anon, authenticated;
grant select, update on public.rsvps to authenticated;
