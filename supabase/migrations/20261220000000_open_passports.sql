-- THIRSTYNALIA 2026: open passport registration + verify-at-door
alter table public.ticket_holders add column if not exists verified boolean not null default true;
alter table public.ticket_holders add column if not exists order_hint text;

-- Anyone can create a passport; it is UNVERIFIED until the door team checks the ticket.
create or replace function public.open_passport_create(p_email text, p_name text, p_city text, p_gender text, p_photo_url text, p_order_hint text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; code text; i int := 0; em text := lower(trim(coalesce(p_email, '')));
begin
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' or char_length(em) > 120 then return jsonb_build_object('ok', false, 'error', 'email'); end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if coalesce(p_photo_url, '') !~ '^https://qnzszxukvugigprimlwi\.supabase\.co/storage/v1/object/public/passports/' then
    return jsonb_build_object('ok', false, 'error', 'photo'); end if;
  -- one open passport per email: return the existing one (door still checks the face and the ticket)
  select * into t from public.ticket_holders where lower(email) = em and verified = false and status = 'valid' order by imported_at limit 1;
  if t.id is null then
  loop
    code := 'TN26-' || upper(translate(substr(md5(gen_random_uuid()::text), 1, 6), '01', 'XY'));
    exit when not exists (select 1 from public.ticket_holders where entry_code = code);
    i := i + 1; exit when i > 20;
  end loop;
  insert into public.ticket_holders (ticket_ref, order_ref, email, buyer_name, ticket_type, status, verified, order_hint,
    entry_code, holder_name, holder_city, holder_gender, photo_url, claimed_at)
  values ('OPEN-' || replace(gen_random_uuid()::text, '-', ''), null, em, left(trim(p_name), 60), 'TO BE VERIFIED', 'valid', false,
    nullif(left(upper(trim(coalesce(p_order_hint, ''))), 40), ''), code, left(trim(p_name), 60),
    left(upper(trim(coalesce(p_city, 'LAGOS'))), 40), case when p_gender in ('M', 'F') then p_gender end, p_photo_url, now())
  returning * into t;
  end if;
  return jsonb_build_object('ok', true, 'claim_token', t.claim_token, 'ticket', jsonb_build_object(
    'id', t.id, 'ticket_type', t.ticket_type, 'buyer_name', t.buyer_name, 'claimed', true, 'holder_name', t.holder_name,
    'holder_city', t.holder_city, 'holder_gender', t.holder_gender, 'photo', t.photo_url, 'is_buyer', false,
    'entry_code', t.entry_code, 'claimed_at', t.claimed_at, 'checked_in', false, 'verified', false));
end; $$;

-- Friend/own link view also reports verified
create or replace function public.ticket_by_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.ticket_holders%rowtype;
begin
  if char_length(coalesce(p_token, '')) < 30 then return jsonb_build_object('found', false); end if;
  select * into t from public.ticket_holders where claim_token = p_token and status = 'valid';
  if t.id is null then return jsonb_build_object('found', false); end if;
  return jsonb_build_object('found', true, 'ticket', jsonb_build_object(
    'id', t.id, 'ticket_type', t.ticket_type, 'buyer_name', t.buyer_name,
    'claimed', t.claimed_at is not null, 'holder_name', t.holder_name, 'holder_city', t.holder_city,
    'holder_gender', t.holder_gender, 'photo', t.photo_url, 'is_buyer', t.is_buyer,
    'entry_code', case when t.claimed_at is not null then t.entry_code end,
    'claimed_at', t.claimed_at, 'checked_in', t.checked_in_at is not null, 'verified', t.verified));
end; $$;

-- Door: unverified passports come back as UNVERIFIED (plus any uploaded ticket for the same email)
create or replace function public.door_check(p_pin text, p_code text, p_commit boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; m public.ticket_holders%rowtype; code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g')); first_time boolean;
begin
  if not public.tn_door_ok(p_pin) then return jsonb_build_object('result', 'BAD_PIN'); end if;
  if code !~ '^TN26-' and code ~ '^TN26' then code := 'TN26-' || substr(code, 5); end if;
  select * into t from public.ticket_holders where entry_code = code;
  if t.id is null then return jsonb_build_object('result', 'NOT_FOUND', 'code', code); end if;
  if t.status = 'void' then return jsonb_build_object('result', 'VOID', 'code', code, 'name', t.holder_name); end if;
  first_time := t.checked_in_at is null;
  if not t.verified and first_time then
    select * into m from public.ticket_holders where lower(email) = lower(t.email) and verified and status = 'valid' and claimed_at is null and id <> t.id order by imported_at limit 1;
    return jsonb_build_object('result', 'UNVERIFIED', 'code', code, 'name', t.holder_name, 'photo', t.photo_url, 'city', t.holder_city,
      'email', t.email, 'order_hint', t.order_hint,
      'match', case when m.id is not null then jsonb_build_object('order', m.order_ref, 'ticket_type', m.ticket_type, 'name', m.buyer_name) end);
  end if;
  if p_commit and first_time then
    update public.ticket_holders set checked_in_at = now(), checked_in_by = coalesce(auth.jwt() ->> 'email', 'door'), updated_at = now() where id = t.id
    returning * into t;
  end if;
  return jsonb_build_object('result', case when first_time then (case when p_commit then 'CHECKED_IN' else 'VALID' end) else 'ALREADY' end,
    'code', code, 'name', t.holder_name, 'photo', t.photo_url, 'ticket_type', t.ticket_type, 'city', t.holder_city,
    'checked_in_at', t.checked_in_at, 'checked_in_by', t.checked_in_by);
end; $$;

-- Door: staff checked the ticket (receipt/email) -> verify + admit. Uses up a matching uploaded ticket if there is one.
create or replace function public.door_verify_admit(p_pin text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; m public.ticket_holders%rowtype; code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g')); who text := coalesce(auth.jwt() ->> 'email', 'door');
begin
  if not public.tn_door_ok(p_pin) then return jsonb_build_object('result', 'BAD_PIN'); end if;
  select * into t from public.ticket_holders where entry_code = code for update;
  if t.id is null then return jsonb_build_object('result', 'NOT_FOUND', 'code', code); end if;
  if t.checked_in_at is not null then return public.door_check(p_pin, code, false); end if;
  select * into m from public.ticket_holders where lower(email) = lower(t.email) and verified and status = 'valid' and claimed_at is null and id <> t.id order by imported_at limit 1 for update;
  if m.id is not null then
    update public.ticket_holders set claimed_at = now(), holder_name = t.holder_name, photo_url = t.photo_url, entry_code = null,
      checked_in_at = now(), checked_in_by = who || ' (via ' || code || ')', updated_at = now() where id = m.id;
  end if;
  update public.ticket_holders set verified = true, ticket_type = coalesce(m.ticket_type, 'VERIFIED AT DOOR'), order_ref = coalesce(m.order_ref, t.order_hint),
    checked_in_at = now(), checked_in_by = who, updated_at = now() where id = t.id returning * into t;
  return jsonb_build_object('result', 'CHECKED_IN', 'code', code, 'name', t.holder_name, 'photo', t.photo_url, 'ticket_type', t.ticket_type,
    'city', t.holder_city, 'checked_in_at', t.checked_in_at, 'checked_in_by', t.checked_in_by);
end; $$;

create or replace function public.tn_admin_ticket_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tn_is_admin() then return jsonb_build_object('error', 'not_admin'); end if;
  return jsonb_build_object(
    'tickets', (select count(*) from public.ticket_holders where status = 'valid' and verified),
    'claimed', (select count(*) from public.ticket_holders where status = 'valid' and verified and claimed_at is not null),
    'checked_in', (select count(*) from public.ticket_holders where checked_in_at is not null and verified),
    'unverified', (select count(*) from public.ticket_holders where status = 'valid' and not verified),
    'void', (select count(*) from public.ticket_holders where status = 'void'));
end; $$;

revoke all on function public.open_passport_create(text, text, text, text, text, text), public.door_verify_admit(text, text) from public;
grant execute on function public.open_passport_create(text, text, text, text, text, text), public.door_verify_admit(text, text) to anon, authenticated;
