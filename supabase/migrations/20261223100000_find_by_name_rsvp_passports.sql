-- THIRSTYNALIA 2026 (23 Dec): one passport page for everyone.
-- Email is the common key: email + (Order ID OR first name) shows everything on that email. RSVP guests get an active entry passport (QR) on first find.
create or replace function public.tn_name_words(p text) returns text[] language sql immutable as $$
  select coalesce(array_agg(w), '{}') from regexp_split_to_table(lower(regexp_replace(coalesce(p, ''), '[^A-Za-z ]', ' ', 'g')), '\s+') w where char_length(w) >= 2;
$$;

create or replace function public.tn_ticket_json(t public.ticket_holders) returns jsonb language sql stable as $$
  select jsonb_build_object('id', t.id, 'ref', coalesce(t.order_ref, t.ticket_ref), 'ticket_type', t.ticket_type, 'buyer_name', t.buyer_name,
    'claimed', t.claimed_at is not null, 'holder_name', t.holder_name, 'holder_city', t.holder_city, 'holder_gender', t.holder_gender,
    'photo', t.photo_url, 'is_buyer', t.is_buyer, 'entry_code', case when t.claimed_at is not null then t.entry_code end,
    'claimed_at', t.claimed_at, 'checked_in', t.checked_in_at is not null, 'checked_in_at', t.checked_in_at, 'verified', t.verified, 'claim_token', t.claim_token);
$$;

create or replace function public.ticket_find(p_email text, p_key text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare tickets jsonb; member jsonb; em text := lower(trim(coalesce(p_email, '')));
  k text := lower(regexp_replace(coalesce(p_key, ''), '[^A-Za-z]', '', 'g')); mode text; r public.rsvps%rowtype; code text; i int := 0;
begin
  if em = '' or char_length(regexp_replace(coalesce(p_key, ''), '[^A-Za-z0-9]', '', 'g')) < 2 then return jsonb_build_object('found', false); end if;
  if exists (select 1 from public.tn_ticket_rows(em, p_key)) then
    mode := 'ref';  -- email is the common key: show every ticket/passport on this email, not just this order
    select jsonb_agg(public.tn_ticket_json(t) order by t.ticket_ref) into tickets from public.ticket_holders t where lower(trim(t.email)) = em and t.status = 'valid';
  elsif char_length(k) >= 2 and exists (select 1 from public.ticket_holders t where lower(trim(t.email)) = em and t.status = 'valid'
        and (k = any(public.tn_name_words(t.buyer_name)) or k = any(public.tn_name_words(t.holder_name)))) then
    mode := 'name';
    select jsonb_agg(public.tn_ticket_json(t) order by t.ticket_ref) into tickets from public.ticket_holders t where lower(trim(t.email)) = em and t.status = 'valid';
  else
    -- RSVP guest: email + first name as RSVP'd -> active entry passport (created once, then returned)
    select * into r from public.rsvps where event = 'THIRSTYNALIA 2026' and lower(trim(email)) = em
      and char_length(k) >= 2 and k = any(public.tn_name_words(full_name)) order by created_at limit 1;
    if r.id is null then return jsonb_build_object('found', false); end if;
    mode := 'rsvp';
    if not exists (select 1 from public.ticket_holders where ticket_ref = 'RSVP-' || r.id) then
      loop
        code := 'TN26-' || upper(translate(substr(md5(gen_random_uuid()::text), 1, 6), '01', 'XY'));
        exit when not exists (select 1 from public.ticket_holders where entry_code = code);
        i := i + 1; exit when i > 20;
      end loop;
      insert into public.ticket_holders (ticket_ref, order_ref, email, buyer_name, phone, ticket_type, status, verified, entry_code,
        holder_name, holder_city, photo_url, is_buyer, claimed_at)
      values ('RSVP-' || r.id, null, em, left(trim(r.full_name), 60), r.phone, 'RSVP GUEST', 'valid', true, code,
        left(trim(r.full_name), 60), left(upper(trim(coalesce(nullif(r.city, ''), 'LAGOS'))), 40), r.photo_url, true, now())
      on conflict (ticket_ref) do nothing;
    end if;
    select jsonb_agg(public.tn_ticket_json(t)) into tickets from public.ticket_holders t where t.ticket_ref = 'RSVP-' || r.id and t.status = 'valid';
    if tickets is null then return jsonb_build_object('found', false); end if;
  end if;
  member := public.member_card(em);
  return jsonb_build_object('found', true, 'mode', mode, 'tickets', tickets,
    'member', case when (member ->> 'found')::boolean then member - 'stamped_current' end);
end; $$;
revoke all on function public.ticket_find(text, text) from public;
grant execute on function public.ticket_find(text, text) to anon, authenticated;
