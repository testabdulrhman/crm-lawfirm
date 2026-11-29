-- مواعيد مقابلات التوظيف (service_type='interview' من استبيان المقابلة في الواتساب، 2026-11-29) تُحجز في تقويم
-- المكتب نفسه فلا تتعارض مع مواعيد العملاء — لكنها ليست عميلاً محتملاً، فلا يُفتح لها طلب في «الطلبات الواردة».
create or replace function public.appointment_link_request()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if new.request_id is null and coalesce(new.service_type, '') <> 'interview' then
    new.request_id := public.appointment_request_for(new, true);
  end if;
  return new;
exception when others then
  return new;
end $$;
revoke all on function public.appointment_link_request() from public, anon, authenticated;
