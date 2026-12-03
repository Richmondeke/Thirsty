-- Passport lookup for RSVP guests (read-only) once RSVP has closed
create or replace function public.rsvp_card(p_email text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('found', true, 'name', r.full_name, 'city', r.city, 'photo', r.photo_url, 'created', r.created_at)
    from public.rsvps r
    where r.event = 'THIRSTYNALIA 2026' and lower(r.email) = lower(trim(p_email))
    order by r.created_at limit 1
  ), jsonb_build_object('found', false));
$$;
revoke all on function public.rsvp_card(text) from public;
grant execute on function public.rsvp_card(text) to anon, authenticated;
