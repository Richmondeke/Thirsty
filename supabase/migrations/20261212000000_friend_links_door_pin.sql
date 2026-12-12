-- THIRSTYNALIA 2026: per-ticket friend links, door PIN, void test tickets
-- Each ticket gets a private claim token; /passport?claim=<token> opens only that ticket.
alter table public.ticket_holders add column if not exists claim_token text;
update public.ticket_holders set claim_token = replace(gen_random_uuid()::text, '-', '') || substr(md5(random()::text), 1, 8) where claim_token is null;
alter table public.ticket_holders alter column claim_token set default replace(gen_random_uuid()::text, '-', '') || substr(md5(random()::text), 1, 8);
create unique index if not exists ticket_holders_claim_token_idx on public.ticket_holders (claim_token);

-- Buyer view (email + order): now also returns each ticket's friend link token
create or replace function public.ticket_lookup(p_email text, p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare tickets jsonb; member jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'ticket_type', t.ticket_type, 'buyer_name', t.buyer_name,
      'claimed', t.claimed_at is not null, 'holder_name', t.holder_name, 'holder_city', t.holder_city,
      'holder_gender', t.holder_gender, 'photo', t.photo_url, 'is_buyer', t.is_buyer,
      'entry_code', case when t.claimed_at is not null then t.entry_code end,
      'claimed_at', t.claimed_at, 'checked_in', t.checked_in_at is not null, 'claim_token', t.claim_token)), '[]'::jsonb)
    into tickets from public.tn_ticket_rows(p_email, p_ref) t;
  if jsonb_array_length(tickets) = 0 then return jsonb_build_object('found', false); end if;
  member := public.member_card(p_email);
  return jsonb_build_object('found', true, 'tickets', tickets,
    'member', case when (member ->> 'found')::boolean then member - 'stamped_current' end);
end; $$;

-- Friend view: one ticket by its private token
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
    'claimed_at', t.claimed_at, 'checked_in', t.checked_in_at is not null));
end; $$;

create or replace function public.ticket_claim_by_token(p_token text, p_name text, p_city text, p_gender text, p_photo_url text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; code text; i int := 0;
begin
  if char_length(coalesce(p_token, '')) < 30 then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into t from public.ticket_holders where claim_token = p_token and status = 'valid' for update;
  if t.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if t.claimed_at is not null then return jsonb_build_object('ok', false, 'error', 'already_claimed'); end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if coalesce(p_photo_url, '') !~ '^https://qnzszxukvugigprimlwi\.supabase\.co/storage/v1/object/public/passports/' then
    return jsonb_build_object('ok', false, 'error', 'photo'); end if;
  loop
    code := 'TN26-' || upper(translate(substr(md5(gen_random_uuid()::text), 1, 6), '01', 'XY'));
    exit when not exists (select 1 from public.ticket_holders where entry_code = code);
    i := i + 1; exit when i > 20;
  end loop;
  update public.ticket_holders set entry_code = code, holder_name = left(trim(p_name), 60),
    holder_city = left(upper(trim(coalesce(p_city, 'LAGOS'))), 40), holder_gender = case when p_gender in ('M', 'F') then p_gender end,
    photo_url = p_photo_url, is_buyer = false, claimed_at = now(), updated_at = now()
  where id = t.id;
  return jsonb_build_object('ok', true, 'entry_code', code);
end; $$;

revoke all on function public.ticket_by_token(text), public.ticket_claim_by_token(text, text, text, text, text) from public;
grant execute on function public.ticket_by_token(text), public.ticket_claim_by_token(text, text, text, text, text) to anon, authenticated;
