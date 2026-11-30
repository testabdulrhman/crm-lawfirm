import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import { supabase } from '@/lib/supabase'
import { toast } from '@/hooks/use-toast'
import { uploadFile } from '@/lib/files'
import { arPlural, todayISO, normalizeSaudiPhone } from '@/lib/format'
import type {
  IncomingRequest,
  IncomingRequestInput,
  RequestDocument,
  RequestEvaluation,
  RequestEvaluationInput,
  RequestStatus,
} from '@/types/db'
import { errMessage } from '@/lib/errors'
import { useAuth } from '@/stores/auth'
import { WA_REGION } from '@/hooks/useClientChats'

const LIST_KEY = 'incoming_requests'
const PENDING_KEY = ['incoming_requests', 'pending_count'] as const

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: [LIST_KEY] })
}

function errToast(title: string) {
  return (e: unknown) =>
    toast({
      variant: 'destructive',
      title,
      description: errMessage(e),
    })
}

/* ===================== القائمة ===================== */

export function useRequests(filter: RequestStatus | 'all' = 'all') {
  return useQuery({
    queryKey: [LIST_KEY, filter],
    queryFn: async (): Promise<IncomingRequest[]> => {
      let q = supabase
        .from('incoming_requests')
        .select('*')
        .order('received_at', { ascending: false })
        .order('created_at', { ascending: false })
      if (filter !== 'all') q = q.eq('status', filter)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as IncomingRequest[]
    },
  })
}

/**
 * حال البوابات الثلاث لكل طلب — لعرضها في سجل الاستفسارات بنظرة.
 * ثلاث مجموعات صغيرة (الجداول بعشرات الصفوف) أرخص من join ثلاثي.
 */
export interface RequestGateFlags {
  conflict: Set<string>
  kyc: Set<string>
  memoWritten: Set<string>
  memoApproved: Set<string>
}

export function useRequestGateFlags() {
  return useQuery({
    queryKey: ['request_gate_flags'],
    staleTime: 30_000,
    queryFn: async (): Promise<RequestGateFlags> => {
      const [c, k, m] = await Promise.all([
        supabase.from('conflict_checks').select('request_id'),
        supabase.from('kyc_checks').select('request_id, id_verified'),
        supabase.from('request_evaluations').select('request_id, approved_at'),
      ])
      if (c.error) throw c.error
      if (k.error) throw k.error
      if (m.error) throw m.error
      const flags: RequestGateFlags = {
        conflict: new Set(),
        kyc: new Set(),
        memoWritten: new Set(),
        memoApproved: new Set(),
      }
      for (const r of c.data ?? [])
        if (r.request_id) flags.conflict.add(r.request_id)
      for (const r of k.data ?? [])
        if (r.request_id && r.id_verified) flags.kyc.add(r.request_id)
      for (const r of m.data ?? [])
        if (r.request_id) {
          flags.memoWritten.add(r.request_id)
          if (r.approved_at) flags.memoApproved.add(r.request_id)
        }
      return flags
    },
  })
}

// عدّاد «قيد الدراسة» للـ Sidebar
export function usePendingRequestsCount() {
  return useQuery({
    queryKey: PENDING_KEY,
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from('incoming_requests')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'under_review')
      if (error) throw error
      return count ?? 0
    },
  })
}

// هل يرى المستخدم أي طلب؟ القاعدة تقصر الطلبات على المدير وراكان والمسند له (2026-11-30)،
// فالموظف بلا طلب مسند تُخفى عنه «الطلبات الواردة» من القائمة.
export function useVisibleRequestsCount(enabled = true) {
  return useQuery({
    queryKey: ['incoming_requests', 'visible_count'],
    enabled,
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from('incoming_requests')
        .select('id', { count: 'exact', head: true })
      if (error) throw error
      return count ?? 0
    },
  })
}

/* ===================== طلب واحد + علاقاته ===================== */

export interface RequestDetailData {
  request: IncomingRequest
  evaluations: RequestEvaluation[]
  documents: RequestDocument[]
}

export function useRequest(id: string | null) {
  return useQuery({
    queryKey: [LIST_KEY, 'detail', id],
    enabled: !!id,
    queryFn: async (): Promise<RequestDetailData> => {
      const [reqRes, evalRes, docRes] = await Promise.all([
        supabase.from('incoming_requests').select('*').eq('id', id).single(),
        supabase
          .from('request_evaluations')
          .select('*')
          .eq('request_id', id)
          .order('created_at', { ascending: false }),
        supabase
          .from('request_documents')
          .select('*')
          .eq('request_id', id)
          .is('deleted_at', null) // استبعاد المحذوفة (حذف ناعم)
          .order('created_at', { ascending: false }),
      ])
      if (reqRes.error) throw reqRes.error
      if (evalRes.error) throw evalRes.error
      if (docRes.error) throw docRes.error
      return {
        request: reqRes.data as IncomingRequest,
        evaluations: (evalRes.data ?? []) as RequestEvaluation[],
        documents: (docRes.data ?? []) as RequestDocument[],
      }
    },
  })
}

/* ===================== طلب: إضافة/تعديل ===================== */

export function useCreateRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (
      input: IncomingRequestInput
    ): Promise<IncomingRequest> => {
      const payload: IncomingRequestInput & { assigned_to_id?: string | null; assigned_to_name?: string | null } = {
        status: 'under_review',
        received_at: input.received_at || todayISO(),
        ...input,
      }
      // غير المدير وراكان لا يرى إلا المسند له — فطلبه الجديد يُسند له وإلا رفضته القاعدة
      const me = useAuth.getState().teamMember as { id: string; name: string | null; is_director?: boolean; can_view_all?: boolean } | null
      if (me && !me.is_director && !me.can_view_all && !payload.assigned_to_id) {
        payload.assigned_to_id = me.id
        payload.assigned_to_name = me.name
      }
      const { data, error } = await supabase
        .from('incoming_requests')
        .insert(payload)
        .select()
        .single()
      if (error) throw error
      return data as IncomingRequest
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تمت إضافة الطلب' })
    },
    onError: errToast('تعذّرت إضافة الطلب'),
  })
}

export function useUpdateRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      input,
    }: {
      id: string
      input: Partial<IncomingRequestInput>
    }): Promise<IncomingRequest> => {
      const { data, error } = await supabase
        .from('incoming_requests')
        .update({ ...input, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data as IncomingRequest
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تم تحديث الطلب' })
    },
    onError: errToast('تعذّر تحديث الطلب'),
  })
}

/* ===================== الإسناد ===================== */

export function useAssignRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      assignedToId,
      assignedToName,
    }: {
      id: string
      assignedToId: string
      assignedToName: string
    }): Promise<void> => {
      const { error } = await supabase
        .from('incoming_requests')
        .update({
          assigned_to_id: assignedToId,
          assigned_to_name: assignedToName,
          assigned_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تم إسناد الطلب' })
    },
    onError: errToast('تعذّر إسناد الطلب'),
  })
}

/* ===================== القرار ===================== */

export function useDecideRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      status,
      decisionBy,
      rejectionReason,
    }: {
      id: string
      status: Extract<RequestStatus, 'accepted' | 'rejected' | 'deferred'>
      decisionBy: string
      rejectionReason?: string | null
    }): Promise<void> => {
      const { error } = await supabase
        .from('incoming_requests')
        .update({
          status,
          decision_at: todayISO(),
          decision_by: decisionBy,
          rejection_reason: status === 'rejected' ? rejectionReason ?? null : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: (_d, vars) => {
      invalidateAll(qc)
      const label =
        vars.status === 'accepted'
          ? 'قُبِل الطلب'
          : vars.status === 'rejected'
            ? 'رُفِض الطلب'
            : 'أُجّل الطلب'
      toast({ variant: 'success', title: label })
    },
    onError: errToast('تعذّر تسجيل القرار'),
  })
}

/* ===================== التقييمات ===================== */

/** اعتماد الشريك للمذكرة — المدير وحده (بوابة الوثيقة: لا عقد قبلها) */
export function useApproveEvaluation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (evalId: string): Promise<void> => {
      const { error } = await supabase.rpc('approve_request_evaluation', {
        p_eval: evalId,
      })
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'اعتُمدت المذكرة باسمك' })
    },
    onError: errToast('تعذّر اعتماد المذكرة'),
  })
}

export function useAddEvaluation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: RequestEvaluationInput): Promise<void> => {
      const { error } = await supabase
        .from('request_evaluations')
        .insert(input)
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تمت إضافة التقييم' })
    },
    onError: errToast('تعذّرت إضافة التقييم'),
  })
}

export function useUpdateEvaluation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      input,
    }: {
      id: string
      input: Partial<RequestEvaluationInput>
    }): Promise<void> => {
      const { error } = await supabase
        .from('request_evaluations')
        .update({ ...input, updated_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تم تحديث التقييم' })
    },
    onError: errToast('تعذّر تحديث التقييم'),
  })
}

export function useDeleteEvaluation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const { error } = await supabase
        .from('request_evaluations')
        .delete()
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تم حذف التقييم' })
    },
    onError: errToast('تعذّر حذف التقييم'),
  })
}

/* ===================== المرفقات ===================== */

export function useAddRequestDocument() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      requestId,
      file,
    }: {
      requestId: string
      file: File
    }): Promise<void> => {
      // رفع إلى Supabase Storage ثم تسجيل صف
      const { publicUrl } = await uploadFile(file, {
        folder: 'request_documents',
      })
      const { error } = await supabase.from('request_documents').insert({
        request_id: requestId,
        name: file.name,
        file_url: publicUrl,
        file_type: file.type || null,
        file_size: file.size,
      })
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تم رفع المرفق' })
    },
    onError: errToast('تعذّر رفع المرفق'),
  })
}

/* ===================== مسار العميل (2026-10-14) ===================== */

/** رفع ملفات العميل دفعة واحدة ثم تلخيصها بالذكاء — الملخص يعبّي الحقول الفارغة فقط */
export function useUploadAndSummarize() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ requestId, files }: { requestId: string; files: File[] }) => {
      for (const file of files) {
        const { publicUrl } = await uploadFile(file, { folder: 'request_documents' })
        const { error } = await supabase.from('request_documents').insert({
          request_id: requestId, name: file.name, file_url: publicUrl,
          file_type: file.type || null, file_size: file.size,
        })
        if (error) throw error
      }
      invalidateAll(qc)
      return summarizeRequest(requestId)
    },
    onSuccess: (r) => {
      invalidateAll(qc)
      toast({
        variant: 'success',
        title: 'قُرئت الملفات ولُخّصت',
        description: r.filled.length ? `وعُبّئ من الملفات: ${r.filled.map(fieldLabel).join('، ')}` : undefined,
      })
    },
    onError: (e) => {
      invalidateAll(qc)
      errToast('رُفعت الملفات وتعذّر التلخيص')(e)
    },
  })
}

export function useSummarizeRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (requestId: string) => summarizeRequest(requestId),
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تحدّث الملخص' })
    },
    onError: errToast('تعذّر التلخيص'),
  })
}

async function summarizeRequest(requestId: string): Promise<{ filled: string[] }> {
  const { data, error } = await supabase.functions.invoke('request-summary', { body: { request_id: requestId } })
  if (error) {
    let detail = errMessage(error)
    try {
      const ctx = await (error as { context?: Response }).context?.json()
      if (ctx?.error) detail = ctx.error
    } catch {
      /* الرسالة العامة */
    }
    throw new Error(detail)
  }
  if (data?.error) throw new Error(data.error)
  return { filled: (data?.filled ?? []) as string[] }
}

/**
 * «طلب جديد» من محادثة واتساب (2026-10-14): بعد إنشاء الطلب تُنسخ مرفقات المحادثة ونصّها إلى ملفات الطلب
 * في الخادم (wa-inbox → to_request)، ثم يُلخَّص الطلب منها. يعمل في الخلفية بعد الانتقال لصفحة الطلب.
 */
export function useWaChatToRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ phone, requestId }: { phone: string; requestId: string }) => {
      const { data, error } = await supabase.functions.invoke('wa-inbox', {
        body: { action: 'to_request', phone, request_id: requestId },
        region: WA_REGION,
      })
      if (error) {
        let detail = errMessage(error)
        try {
          const ctx = await (error as { context?: Response }).context?.json()
          if (ctx?.message) detail = ctx.message
        } catch {
          /* الرسالة العامة */
        }
        throw new Error(detail)
      }
      const r = data as { copied: string[]; failed: string[]; chat: boolean }
      invalidateAll(qc)
      let summarized = false
      if (r.copied.length || r.chat) {
        summarized = await summarizeRequest(requestId).then(() => true, () => false)
      }
      return { ...r, summarized }
    },
    onSuccess: (r) => {
      invalidateAll(qc)
      const files = r.copied.length ? arPlural(r.copied.length, { one: 'ملف واحد', two: 'ملفان', many: 'ملفات' }) : 'لا مرفقات'
      toast({
        variant: r.failed.length ? 'default' : 'success',
        title: `نُقلت المحادثة إلى الطلب: ${files}${r.chat ? ' ونص المحادثة' : ''}${r.summarized ? ' — ولُخّصت' : ''}`,
        description: r.failed.length ? `تعذّر نسخ: ${r.failed.join('، ')}` : undefined,
      })
    },
    onError: (e) => {
      invalidateAll(qc)
      errToast('أُنشئ الطلب وتعذّر نقل ملفات المحادثة')(e)
    },
  })
}

const fieldLabel = (k: string) =>
  ({ opponent_name: 'الخصم', court_name: 'المحكمة', claim_number: 'رقم القضية', case_type: 'نوع القضية', critical_date: 'التاريخ الحرج', critical_date_kind: 'نوعه' } as Record<string, string>)[k] ?? k

/** نقل الطلب بين مراحل المسار (السحب في اللوحة أو زرّ الخطوة التالية) */
export function useSetRequestStage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, stage }: { id: string; stage: import('@/types/db').RequestStage }) => {
      const { error } = await supabase.from('incoming_requests').update({ stage }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidateAll(qc),
    onError: errToast('تعذّر نقل الطلب'),
  })
}

/* ===================== صندوق الطلبات (2026-11-21) ===================== */

/** «أرسلنا العرض» — لعرض أُرسل من خارج النظام (الواتساب يدوياً أو PDF)؛ المرحلة تصير «عرض سعر» */
export function useMarkQuoteSent() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, sentAt, amount }: { id: string; sentAt: string; amount: number | null }) => {
      const { error } = await supabase
        .from('incoming_requests')
        .update({
          quote_sent_at: new Date(`${sentAt}T12:00:00`).toISOString(),
          ...(amount != null ? { quote_amount: amount } : {}),
          stage: 'quoted',
        })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'سُجّل إرسال العرض — صار في «بانتظار رد العميل»' })
    },
    onError: errToast('تعذّر تسجيل العرض'),
  })
}

/** إغلاق الطلب: «اعتذرنا» أو «العميل ما رجع» — كلاهما status=rejected ويفرّقهما close_reason */
export function useCloseRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      reason,
      note,
      decisionBy,
    }: {
      id: string
      reason: 'declined' | 'no_response'
      note: string | null
      decisionBy: string
    }) => {
      const { error } = await supabase
        .from('incoming_requests')
        .update({
          status: 'rejected',
          close_reason: reason,
          rejection_reason: note?.trim() || (reason === 'no_response' ? 'لم يرد العميل على العرض' : null),
          decision_at: todayISO(),
          decision_by: decisionBy,
        })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: (_d, v) => {
      invalidateAll(qc)
      toast({ variant: 'success', title: v.reason === 'no_response' ? 'أُغلق — العميل ما رجع' : 'سُجّل الاعتذار' })
    },
    onError: errToast('تعذّر إغلاق الطلب'),
  })
}

/** «ذكّره» — رسالة متابعة على الواتساب (نص حر داخل النافذة، وإلا قالب followup المعتمد) ثم يُعدّ التذكير */
export function useFollowUpRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ r, message }: { r: IncomingRequest; message: string }) => {
      const phone = normalizeSaudiPhone(r.client_phone ?? '')
      if (!phone) throw new Error('رقم جوال العميل غير صحيح أو غير مسجّل في الطلب')
      const flat = message.replace(/\s+/g, ' ').trim()
      const { data, error } = await supabase.functions.invoke('whatsapp-send', {
        body: {
          phone,
          message,
          recipient_name: r.client_name ?? 'عميل',
          fallback_template: { name: 'followup', lang: 'ar', params: [flat.slice(0, 1000)] },
        },
      })
      if (error || !data?.success) throw new Error(data?.detail || data?.error || errMessage(error) || 'تعذّر الإرسال')
      const { error: e2 } = await supabase
        .from('incoming_requests')
        .update({ followup_count: (r.followup_count ?? 0) + 1, last_followup_at: new Date().toISOString() })
        .eq('id', r.id)
      if (e2) throw e2
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'أُرسل التذكير على الواتساب' })
    },
    onError: errToast('لم يُرسل التذكير'),
  })
}

// حذف ناعم: نضبط deleted_at/deleted_by فقط، ولا نلمس Storage إطلاقاً.
export function useDeleteRequestDocument() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      deletedBy,
    }: {
      id: string
      deletedBy: string | null
    }): Promise<void> => {
      const { error } = await supabase
        .from('request_documents')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: deletedBy,
        })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      invalidateAll(qc)
      toast({ variant: 'success', title: 'تم حذف المرفق (يمكن استرجاعه)' })
    },
    onError: errToast('تعذّر حذف المرفق'),
  })
}
