-- THIRSTYNALIA 2026: door search (entry code, order/ticket ID from our site or tix.africa, email, name, phone) + admit by row
create or replace function public.door_search(p_pin text, p_q text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_q, ''))); qn text; qd text; rows jsonb; rs jsonb;
begin
  if not public.tn_door_ok(p_pin) then return jsonb_build_object('result', 'BAD_PIN'); end if;
  if char_length(q) < 2 then return jsonb_build_object('result', 'OK', 'rows', '[]'::jsonb); end if;
  qn := public.tn_norm_ref(q); qd := regexp_replace(q, '\D', '', 'g');
  with hits as (
    select t.*, case
        when upper(t.entry_code) = upper(q) or upper(replace(t.entry_code, '-', '')) = upper(replace(q, '-', '')) then 0
        when char_length(qn) >= 4 and (public.tn_norm_ref(t.order_ref) = qn or public.tn_norm_ref(t.ticket_ref) = qn or public.tn_norm_ref(t.ticket_ref) like qn || '%') then 1
        when position('@' in q) > 0 and lower(t.email) = q then 2
        when char_length(qd) >= 7 and regexp_replace(coalesce(t.phone, ''), '\D', '', 'g') like '%' || right(qd, 9) then 3
        when lower(t.email) like q || '%' then 4
        else 5 end as rank
    from public.ticket_holders t
    where t.status in ('valid', 'void') and (
      upper(t.entry_code) = upper(q) or upper(replace(t.entry_code, '-', '')) = upper(replace(q, '-', ''))
      or (char_length(qn) >= 4 and (public.tn_norm_ref(t.order_ref) = qn or public.tn_norm_ref(t.ticket_ref) = qn or public.tn_norm_ref(t.ticket_ref) like qn || '%'))
      or (char_length(q) >= 3 and lower(t.email) like '%' || q || '%')
      or (char_length(q) >= 3 and (lower(t.holder_name) like '%' || q || '%' or lower(t.buyer_name) like '%' || q || '%'))
      or (char_length(qd) >= 7 and regexp_replace(coalesce(t.phone, ''), '\D', '', 'g') like '%' || right(qd, 9)))
    order by rank, t.holder_name nulls last limit 30)
  select coalesce(jsonb_agg(jsonb_build_object('kind', 'ticket', 'id', h.id, 'name', coalesce(h.holder_name, h.buyer_name), 'buyer_name', h.buyer_name,
      'email', h.email, 'phone', h.phone, 'ticket_type', h.ticket_type, 'order', coalesce(h.order_ref, h.order_hint), 'code', h.entry_code,
      'photo', h.photo_url, 'city', h.holder_city, 'claimed', h.claimed_at is not null, 'verified', h.verified, 'status', h.status,
      'checked_in_at', h.checked_in_at, 'checked_in_by', h.checked_in_by,
      'group_total', (select count(*) from public.ticket_holders g where lower(g.email) = lower(h.email) and g.status = 'valid'),
      'group_in', (select count(*) from public.ticket_holders g where lower(g.email) = lower(h.email) and g.status = 'valid' and g.checked_in_at is not null))
    order by h.rank), '[]'::jsonb) into rows from hits h;
  -- RSVP guests who never opened their passport (no row yet, no ticket on that email)
  if char_length(q) >= 3 then
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'rsvp', 'id', r.id, 'name', r.full_name, 'email', r.email, 'phone', r.phone,
        'ticket_type', 'RSVP GUEST (NO PASSPORT YET)', 'photo', r.photo_url, 'city', upper(coalesce(r.city, '')), 'claimed', false, 'verified', true,
        'status', 'valid', 'checked_in_at', null, 'group_total', 1, 'group_in', 0)), '[]'::jsonb) into rs
    from (select * from public.rsvps r where r.event = 'THIRSTYNALIA 2026'
      and (lower(r.email) like '%' || q || '%' or lower(r.full_name) like '%' || q || '%'
           or (char_length(qd) >= 7 and regexp_replace(coalesce(r.phone, ''), '\D', '', 'g') like '%' || right(qd, 9)))
      and not exists (select 1 from public.ticket_holders t where t.ticket_ref = 'RSVP-' || r.id or lower(t.email) = lower(r.email))
      order by r.full_name limit 15) r;
    rows := rows || rs;
  end if;
  return jsonb_build_object('result', 'OK', 'rows', rows);
end; $$;

create or replace function public.door_admit_id(p_pin text, p_kind text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; r public.rsvps%rowtype; code text; i int := 0; who text := coalesce(auth.jwt() ->> 'email', 'door');
begin
  if not public.tn_door_ok(p_pin) then return jsonb_build_object('result', 'BAD_PIN'); end if;
  if p_kind = 'rsvp' then
    select * into r from public.rsvps where id = p_id and event = 'THIRSTYNALIA 2026';
    if r.id is null then return jsonb_build_object('result', 'NOT_FOUND'); end if;
    select * into t from public.ticket_holders where ticket_ref = 'RSVP-' || r.id;
    if t.id is null then
      loop
        code := 'TN26-' || upper(translate(substr(md5(gen_random_uuid()::text), 1, 6), '01', 'XY'));
        exit when not exists (select 1 from public.ticket_holders where entry_code = code);
        i := i + 1; exit when i > 20;
      end loop;
      insert into public.ticket_holders (ticket_ref, email, buyer_name, phone, ticket_type, status, verified, entry_code,
        holder_name, holder_city, photo_url, is_buyer, claimed_at)
      values ('RSVP-' || r.id, lower(trim(r.email)), left(trim(r.full_name), 60), r.phone, 'RSVP GUEST', 'valid', true, code,
        left(trim(r.full_name), 60), left(upper(trim(coalesce(nullif(r.city, ''), 'LAGOS'))), 40), r.photo_url, true, now())
      returning * into t;
    end if;
  else
    select * into t from public.ticket_holders where id = p_id for update;
    if t.id is null then return jsonb_build_object('result', 'NOT_FOUND'); end if;
  end if;
  if t.status = 'void' then return jsonb_build_object('result', 'VOID', 'code', t.entry_code, 'name', coalesce(t.holder_name, t.buyer_name)); end if;
  if t.checked_in_at is not null then
    return jsonb_build_object('result', 'ALREADY', 'code', t.entry_code, 'name', coalesce(t.holder_name, t.buyer_name), 'photo', t.photo_url,
      'ticket_type', t.ticket_type, 'city', t.holder_city, 'checked_in_at', t.checked_in_at, 'checked_in_by', t.checked_in_by);
  end if;
  if not t.verified and t.entry_code is not null then return public.door_verify_admit(p_pin, t.entry_code); end if;
  update public.ticket_holders set checked_in_at = now(), checked_in_by = who || ' (search)', updated_at = now() where id = t.id returning * into t;
  return jsonb_build_object('result', 'CHECKED_IN', 'code', t.entry_code, 'name', coalesce(t.holder_name, t.buyer_name), 'photo', t.photo_url,
    'ticket_type', t.ticket_type, 'city', t.holder_city, 'checked_in_at', t.checked_in_at, 'checked_in_by', t.checked_in_by);
end; $$;

revoke all on function public.door_search(text, text), public.door_admit_id(text, text, uuid) from public;
grant execute on function public.door_search(text, text), public.door_admit_id(text, text, uuid) to anon, authenticated;
