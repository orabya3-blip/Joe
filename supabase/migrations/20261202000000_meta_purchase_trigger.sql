-- Send every new order to the meta-capi Edge Function (Meta Conversions API).
create extension if not exists pg_net with schema extensions;

create or replace function public.notify_meta_purchase()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform net.http_post(
      url := 'https://bwcwawfxoyubecowcjsu.supabase.co/functions/v1/meta-capi',
      body := jsonb_build_object('type', 'INSERT', 'table', 'orders', 'record', jsonb_build_object('id', new.id)),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 5000
    );
  exception when others then
    raise warning 'meta purchase webhook failed: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists meta_purchase on public.orders;
create trigger meta_purchase
after insert on public.orders
for each row execute function public.notify_meta_purchase();
