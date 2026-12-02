-- Let admins save the Store CMS settings (meta pixel, whatsapp, hero, ...).
-- Without an UPDATE policy, RLS silently updates 0 rows and the admin panel still says "saved".
create or replace function public.is_staff_admin()
returns boolean
language sql
security definer
set search_path = public
as $$
  select
    (auth.jwt() ->> 'email') in ('contact@joe-wear.com', 'admin@joe-wear.com')
    or exists (select 1 from public.users where id = auth.uid() and role = 'admin');
$$;

drop policy if exists "Admins can update store settings" on public.store_settings;
create policy "Admins can update store settings"
on public.store_settings
for update
to authenticated
using (public.is_staff_admin())
with check (public.is_staff_admin());
