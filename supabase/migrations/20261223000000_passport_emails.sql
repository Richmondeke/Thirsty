-- THIRSTYNALIA 2026: email each passport holder their passport (sent through Mailchimp by /api/passport-email)
alter table public.ticket_holders add column if not exists passport_emailed_at timestamptz;

-- p_mode 'auto'   : send only if this passport was never emailed (fired when a passport is created/backfilled)
--        'resend' : guest asked again; at most once every 10 minutes
create or replace function public.tn_server_passport_mail(p_key text, p_token text, p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.ticket_holders%rowtype; n int;
begin
  if not public.tn_server_ok(p_key) then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if char_length(coalesce(p_token, '')) < 30 then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into t from public.ticket_holders where claim_token = p_token and status = 'valid' and claimed_at is not null;
  if t.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_mode = 'auto' and t.passport_emailed_at is not null then return jsonb_build_object('ok', false, 'error', 'already'); end if;
  if t.passport_emailed_at > now() - interval '10 minutes' then return jsonb_build_object('ok', false, 'error', 'recent'); end if;
  update public.ticket_holders set passport_emailed_at = now() where id = t.id;
  select count(*) into n from public.ticket_holders where lower(email) = lower(t.email) and status = 'valid' and claimed_at is not null;
  return jsonb_build_object('ok', true, 'email', lower(trim(t.email)), 'name', t.holder_name, 'buyer_name', t.buyer_name,
    'code', t.entry_code, 'ticket_type', t.ticket_type, 'verified', t.verified, 'order_ref', t.order_ref, 'passports', n);
end; $$;
revoke all on function public.tn_server_passport_mail(text, text, text) from public, authenticated;
grant execute on function public.tn_server_passport_mail(text, text, text) to anon;
