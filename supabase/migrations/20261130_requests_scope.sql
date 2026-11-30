-- «الطلبات الواردة تطلع للكل!» (بلاغ المدير 2026-11-30): كانت سياسة incoming_requests `authenticated_all = true`
-- فيقرأ كل موظف كل طلب. القرار: المدير وراكان (is_office_viewer_caller) يرون الكل، والموظف يرى المسند له فقط
-- — نفس قاعدة طلبات التوظيف وواتساب غير المصنّف. والحذف للمدير وحده كمصفوفة الصلاحيات.
-- الترقرات (موعد ← طلب) ودوال الخادم بمفتاح الخدمة لا تتأثر.

drop policy if exists requests_scope on public.incoming_requests;
create policy requests_scope on public.incoming_requests as restrictive for all to authenticated
  using ((select public.is_office_viewer_caller()) or assigned_to_id = (select public.my_member_id()))
  with check ((select public.is_office_viewer_caller()) or assigned_to_id = (select public.my_member_id()));

drop policy if exists perm_delete_director on public.incoming_requests;
create policy perm_delete_director on public.incoming_requests as restrictive for delete to authenticated
  using ((select public.is_director_caller()));

-- ما يتبع الطلب يتبع صلاحيته: من لا يرى الطلب لا يرى تعارضه ولا هويته ولا تقييمه ولا مستنداته.
do $$
declare t text;
begin
  foreach t in array array['conflict_checks', 'kyc_checks', 'request_evaluations', 'request_documents'] loop
    execute format('drop policy if exists request_scope on public.%I', t);
    execute format($p$
      create policy request_scope on public.%1$I as restrictive for all to authenticated
        using (request_id is null or (select public.is_office_viewer_caller())
               or exists (select 1 from public.incoming_requests r where r.id = %1$I.request_id))
        with check (request_id is null or (select public.is_office_viewer_caller())
               or exists (select 1 from public.incoming_requests r where r.id = %1$I.request_id))
    $p$, t);
  end loop;
end $$;
