-- THIRSTYNALIA 2026: ticket-holder passports (entry passes) + door check-in
-- Tickets are bought on tix.africa; admins import the buyer CSV here.

create table if not exists public.ticket_holders (
  id uuid primary key default gen_random_uuid(),
  ticket_ref text not null unique,          -- per-ticket reference from the tix.africa export
  order_ref text,                           -- order number (one order can hold several tickets)
  email text not null,
  buyer_name text,
  phone text,
  ticket_type text,
  status text not null default 'valid' check (status in ('valid', 'void')),
  entry_code text unique,                   -- TN26-XXXXXX, issued when the passport is claimed
  holder_name text,
  holder_city text,
  holder_gender text,
  photo_url text,
  is_buyer boolean not null default false,  -- "this ticket is for me" (links Thirsty member stamps)
  claimed_at timestamptz,
  checked_in_at timestamptz,
  checked_in_by text,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ticket_holders_email_idx on public.ticket_holders (lower(email));
create index if not exists ticket_holders_order_idx on public.ticket_holders (upper(order_ref));
alter table public.ticket_holders enable row level security;
revoke all on public.ticket_holders from anon, authenticated;
drop policy if exists ticket_holders_admin_read on public.ticket_holders;
create policy ticket_holders_admin_read on public.ticket_holders for select to authenticated using (public.tn_is_admin());
grant select on public.ticket_holders to authenticated;

-- private settings (door PIN hash)
create table if not exists public.tn_settings (key text primary key, value text, updated_at timestamptz default now());
alter table public.tn_settings enable row level security;
revoke all on public.tn_settings from anon, authenticated;

create or replace function public.tn_norm_ref(p text) returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

-- Tickets a buyer can see: email + (ticket ref or order ref) must both match
create or replace function public.tn_ticket_rows(p_email text, p_ref text)
returns setof public.ticket_holders language sql stable security definer set search_path = public as $$
  select t.* from public.ticket_holders t
  where t.status = 'valid'
    and lower(trim(t.email)) = lower(trim(coalesce(p_email, '')))
    and char_length(public.tn_norm_ref(p_ref)) >= 3
    and (public.tn_norm_ref(t.ticket_ref) = public.tn_norm_ref(p_ref) or public.tn_norm_ref(t.order_ref) = public.tn_norm_ref(p_ref))
  order by t.ticket_ref;
$$;
revoke all on function public.tn_ticket_rows(text, text) from public, anon, authenticated;

create or replace function public.ticket_lookup(p_email text, p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare tickets jsonb; member jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'ticket_type', t.ticket_type, 'buyer_name', t.buyer_name,
      'claimed', t.claimed_at is not null, 'holder_name', t.holder_name, 'holder_city', t.holder_city,
      'holder_gender', t.holder_gender, 'photo', t.photo_url, 'is_buyer', t.is_buyer,
      'entry_code', case when t.claimed_at is not null then t.entry_code end,
      'claimed_at', t.claimed_at, 'checked_in', t.checked_in_at is not null)), '[]'::jsonb)
    into tickets from public.tn_ticket_rows(p_email, p_ref) t;
  if jsonb_array_length(tickets) = 0 then return jsonb_build_object('found', false); end if;
  member := public.member_card(p_email);
  return jsonb_build_object('found', true, 'tickets', tickets,
    'member', case when (member ->> 'found')::boolean then member - 'stamped_current' end);
end; $$;

create or replace function public.ticket_claim(p_email text, p_ref text, p_ticket_id uuid, p_name text, p_city text, p_gender text, p_photo_url text, p_for_me boolean)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare t public.ticket_holders%rowtype; code text; uid uuid; ev uuid; i int := 0;
begin
  select * into t from public.tn_ticket_rows(p_email, p_ref) r where r.id = p_ticket_id;
  if t.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if t.claimed_at is not null then return jsonb_build_object('ok', false, 'error', 'already_claimed'); end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if coalesce(p_photo_url, '') !~ '^https://qnzszxukvugigprimlwi\.supabase\.co/storage/v1/object/public/passports/' then
    return jsonb_build_object('ok', false, 'error', 'photo'); end if;
  if p_for_me and exists (select 1 from public.ticket_holders x where lower(x.email) = lower(t.email) and x.is_buyer) then p_for_me := false; end if;
  loop
    code := 'TN26-' || upper(translate(substr(md5(gen_random_uuid()::text), 1, 6), '01', 'XY'));
    exit when not exists (select 1 from public.ticket_holders where entry_code = code);
    i := i + 1; exit when i > 20;
  end loop;
  update public.ticket_holders set entry_code = code, holder_name = left(trim(p_name), 60),
    holder_city = left(upper(trim(coalesce(p_city, 'LAGOS'))), 40), holder_gender = case when p_gender in ('M', 'F') then p_gender end,
    photo_url = p_photo_url, is_buyer = coalesce(p_for_me, false), claimed_at = now(), updated_at = now()
  where id = t.id;
  -- Thirsty members claiming their own ticket get a PAID stamp on their passport history
  if coalesce(p_for_me, false) then
    uid := public.tn_find_member(lower(t.email));
    select id into ev from public.events where is_current limit 1;
    if uid is not null and ev is not null then
      insert into public.event_attendance (user_id, event_id, status, source) values (uid, ev, 'PAID', 'ticket')
      on conflict (user_id, event_id) do update set status = case when event_attendance.status = 'CHECKED_IN' then 'CHECKED_IN' else 'PAID' end;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'entry_code', code);
end; $$;

-- ---------- admin ----------
create or replace function public.tn_admin_import_tickets(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; ins int := 0; upd int := 0; skipped int := 0; existed boolean;
begin
  if not public.tn_is_admin() then return jsonb_build_object('error', 'not_admin'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(r ->> 'ticket_ref', '') = '' or coalesce(r ->> 'email', '') !~ '@' then skipped := skipped + 1; continue; end if;
    select exists(select 1 from public.ticket_holders where ticket_ref = r ->> 'ticket_ref') into existed;
    insert into public.ticket_holders (ticket_ref, order_ref, email, buyer_name, phone, ticket_type, status)
    values (r ->> 'ticket_ref', nullif(r ->> 'order_ref', ''), lower(trim(r ->> 'email')), nullif(r ->> 'buyer_name', ''),
            nullif(r ->> 'phone', ''), nullif(r ->> 'ticket_type', ''), case when r ->> 'status' = 'void' then 'void' else 'valid' end)
    on conflict (ticket_ref) do update set order_ref = excluded.order_ref, email = excluded.email, buyer_name = excluded.buyer_name,
      phone = excluded.phone, ticket_type = excluded.ticket_type, status = excluded.status, updated_at = now();
    if existed then upd := upd + 1; else ins := ins + 1; end if;
  end loop;
  return jsonb_build_object('inserted', ins, 'updated', upd, 'skipped', skipped);
end; $$;

create or replace function public.tn_admin_ticket_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tn_is_admin() then return jsonb_build_object('error', 'not_admin'); end if;
  return jsonb_build_object(
    'tickets', (select count(*) from public.ticket_holders where status = 'valid'),
    'claimed', (select count(*) from public.ticket_holders where status = 'valid' and claimed_at is not null),
    'checked_in', (select count(*) from public.ticket_holders where checked_in_at is not null),
    'void', (select count(*) from public.ticket_holders where status = 'void'));
end; $$;

create or replace function public.tn_admin_reset_ticket(p_ticket_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.tn_is_admin() then return jsonb_build_object('error', 'not_admin'); end if;
  update public.ticket_holders set entry_code = null, holder_name = null, holder_city = null, holder_gender = null, photo_url = null,
    is_buyer = false, claimed_at = null, checked_in_at = null, checked_in_by = null, updated_at = now() where id = p_ticket_id;
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.tn_admin_set_door_pin(p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.tn_is_admin() then return jsonb_build_object('error', 'not_admin'); end if;
  if char_length(coalesce(p_pin, '')) < 6 then return jsonb_build_object('error', 'pin_too_short'); end if;
  insert into public.tn_settings (key, value) values ('door_pin_sha', encode(sha256(convert_to('tn26:' || p_pin, 'UTF8')), 'hex'))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return jsonb_build_object('ok', true);
end; $$;

-- ---------- door ----------
create or replace function public.tn_door_ok(p_pin text) returns boolean language sql stable security definer set search_path = public as $$
  select public.tn_is_admin() or exists (select 1 from public.tn_settings s where s.key = 'door_pin_sha'
    and s.value = encode(sha256(convert_to('tn26:' || coalesce(p_pin, ''), 'UTF8')), 'hex'));
$$;
revoke all on function public.tn_door_ok(text) from public, anon, authenticated;

create or replace function public.door_check(p_pin text, p_code text, p_commit boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g')); first_time boolean;
begin
  if not public.tn_door_ok(p_pin) then return jsonb_build_object('result', 'BAD_PIN'); end if;
  if code !~ '^TN26-' and code ~ '^TN26' then code := 'TN26-' || substr(code, 5); end if;
  select * into t from public.ticket_holders where entry_code = code;
  if t.id is null then return jsonb_build_object('result', 'NOT_FOUND', 'code', code); end if;
  if t.status = 'void' then return jsonb_build_object('result', 'VOID', 'code', code, 'name', t.holder_name); end if;
  first_time := t.checked_in_at is null;
  if p_commit and first_time then
    update public.ticket_holders set checked_in_at = now(), checked_in_by = coalesce(auth.jwt() ->> 'email', 'door'), updated_at = now() where id = t.id
    returning * into t;
  end if;
  return jsonb_build_object('result', case when first_time then (case when p_commit then 'CHECKED_IN' else 'VALID' end) else 'ALREADY' end,
    'code', code, 'name', t.holder_name, 'photo', t.photo_url, 'ticket_type', t.ticket_type, 'city', t.holder_city,
    'checked_in_at', t.checked_in_at, 'checked_in_by', t.checked_in_by);
end; $$;

create or replace function public.door_stats(p_pin text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tn_door_ok(p_pin) then return jsonb_build_object('result', 'BAD_PIN'); end if;
  return jsonb_build_object('result', 'OK',
    'checked_in', (select count(*) from public.ticket_holders where checked_in_at is not null),
    'claimed', (select count(*) from public.ticket_holders where status = 'valid' and claimed_at is not null));
end; $$;

revoke all on function public.ticket_lookup(text, text), public.ticket_claim(text, text, uuid, text, text, text, text, boolean),
  public.tn_admin_import_tickets(jsonb), public.tn_admin_ticket_stats(), public.tn_admin_reset_ticket(uuid), public.tn_admin_set_door_pin(text),
  public.door_check(text, text, boolean), public.door_stats(text) from public;
grant execute on function public.ticket_lookup(text, text), public.ticket_claim(text, text, uuid, text, text, text, text, boolean),
  public.door_check(text, text, boolean), public.door_stats(text) to anon, authenticated;
grant execute on function public.tn_admin_import_tickets(jsonb), public.tn_admin_ticket_stats(), public.tn_admin_reset_ticket(uuid),
  public.tn_admin_set_door_pin(text) to authenticated;
