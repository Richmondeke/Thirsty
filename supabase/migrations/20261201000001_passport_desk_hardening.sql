-- Signed-in-only RPCs: not callable by anon. Trigger helpers: not callable over the API at all.
revoke execute on function public.my_passport() from anon;
revoke execute on function public.stamp_me_in(text, text, text) from anon;
revoke execute on function public.update_my_passport(text, text, text, text, text, text) from anon;
revoke execute on function public.tn_is_admin() from anon;
revoke execute on function public.check_in_user(text) from anon;
revoke execute on function public.handle_new_user() from anon, authenticated;
revoke execute on function public.generate_unique_thirsty_id() from anon, authenticated;
alter function public.passport_desk_version() set search_path = public;
