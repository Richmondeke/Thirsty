-- THIRSTYNALIA 2026: on-site ticket sales via Paystack.
-- Only the site's own /api functions (holding TN_SERVER_KEY) can create or confirm orders.
create table if not exists public.ticket_orders (
  reference text primary key,            -- Paystack reference, shown to buyers as their Order ID
  email text not null,
  buyer_name text,
  phone text,
  tier text not null,
  tier_name text not null,
  qty int not null check (qty between 1 and 10),
  unit_kobo bigint not null,
  amount_kobo bigint not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  paystack_id bigint,
  channel text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ticket_orders_email_idx on public.ticket_orders (lower(email));
alter table public.ticket_orders enable row level security;
revoke all on public.ticket_orders from anon, authenticated;
drop policy if exists ticket_orders_admin_read on public.ticket_orders;
create policy ticket_orders_admin_read on public.ticket_orders for select to authenticated using (public.tn_is_admin());
grant select on public.ticket_orders to authenticated;

create or replace function public.tn_server_ok(p_key text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tn_settings s where s.key = 'server_key_sha'
    and s.value = encode(sha256(convert_to('tn26srv:' || coalesce(p_key, ''), 'UTF8')), 'hex'));
$$;
revoke all on function public.tn_server_ok(text) from public, anon, authenticated;

-- p_action: 'create' (pending order) | 'paid' (confirm + issue tickets, idempotent) | 'get'
create or replace function public.tn_server_order(p_key text, p_action text, p_order jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.ticket_orders%rowtype; i int; ref text := p_order ->> 'reference';
begin
  if not public.tn_server_ok(p_key) then return jsonb_build_object('error', 'forbidden'); end if;
  if p_action = 'create' then
    insert into public.ticket_orders (reference, email, buyer_name, phone, tier, tier_name, qty, unit_kobo, amount_kobo)
    values (ref, lower(trim(p_order ->> 'email')), p_order ->> 'name', p_order ->> 'phone', p_order ->> 'tier', p_order ->> 'tier_name',
            (p_order ->> 'qty')::int, (p_order ->> 'unit_kobo')::bigint, (p_order ->> 'amount_kobo')::bigint)
    returning * into o;
    return jsonb_build_object('ok', true, 'reference', o.reference);
  end if;
  select * into o from public.ticket_orders where reference = ref for update;
  if o.reference is null then return jsonb_build_object('error', 'not_found'); end if;
  if p_action = 'paid' then
    if (p_order ->> 'amount_kobo')::bigint is distinct from o.amount_kobo then
      return jsonb_build_object('error', 'amount_mismatch', 'expected', o.amount_kobo);
    end if;
    if o.status <> 'paid' then
      update public.ticket_orders set status = 'paid', paystack_id = nullif(p_order ->> 'paystack_id', '')::bigint,
        channel = p_order ->> 'channel', paid_at = coalesce((p_order ->> 'paid_at')::timestamptz, now()), updated_at = now()
      where reference = ref returning * into o;
      for i in 1..o.qty loop
        insert into public.ticket_holders (ticket_ref, order_ref, email, buyer_name, phone, ticket_type, status)
        values (o.reference || '-' || i, o.reference, o.email, o.buyer_name, o.phone, o.tier_name, 'valid')
        on conflict (ticket_ref) do nothing;
      end loop;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'reference', o.reference, 'status', o.status, 'email', o.email, 'qty', o.qty,
    'tier_name', o.tier_name, 'amount_kobo', o.amount_kobo, 'name', o.buyer_name);
end; $$;
revoke all on function public.tn_server_order(text, text, jsonb) from public;
grant execute on function public.tn_server_order(text, text, jsonb) to anon;
