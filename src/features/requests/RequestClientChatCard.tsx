import { Link, useLocation } from 'wouter'
import { ChevronLeft, Loader2, MessageCircle } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Ltr } from '@/components/Ltr'
import {
  localPhone,
  requestClientChat,
  threadName,
  useRequestClientThreads,
  useStartRequestChat,
} from '@/hooks/useClientChats'
import { toast } from '@/hooks/use-toast'
import { useCanViewOffice } from '@/hooks/useIsDirector'
import { errMessage } from '@/lib/errors'
import { fmtDate } from '@/lib/format'

/** الحالات التي تُفتح فيها محادثة العميل لمن أُسند إليه الطلب — كما في wa_request_assignee_sees */
const OPEN_STATUSES = ['under_review', 'accepted']

/**
 * «محادثة العميل على الواتساب» في صفحة الطلب الوارد (طلب المدير 2026-10-12): من أُحيل إليه الطلب يرى ما دار
 * مع العميل ويرد من صفحة «واتساب». وإن لم يراسلنا العميل بعد فزرّ «راسل العميل واتساب» يفتح له محادثة
 * جديدة أول رسالة فيها بالقالب المعتمد (2026-11-30).
 */
export function RequestClientChatCard({
  requestId,
  phone,
  status,
}: {
  requestId: string
  phone: string | null
  status: string | null
}) {
  const { data, isLoading } = useRequestClientThreads(phone)
  const start = useStartRequestChat()
  const canViewOffice = useCanViewOffice()
  const [, navigate] = useLocation()

  const canStart = !!phone?.trim() && (canViewOffice || OPEN_STATUSES.includes(status ?? ''))
  if (isLoading || (!data?.length && !canStart)) return null

  const open = () =>
    start.mutate(requestId, {
      onSuccess: (p) => {
        requestClientChat(p)
        navigate('/clients')
      },
      onError: (e) =>
        toast({ variant: 'destructive', title: 'تعذّر فتح محادثة العميل', description: errMessage(e) }),
    })

  return (
    <Card>
      <CardHeader className="flex-row items-center gap-2 space-y-0 pb-3">
        <MessageCircle className="h-4 w-4 text-emerald-600" />
        <CardTitle className="text-base">محادثة العميل على الواتساب</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {data?.length ? (
          data.map((t) => (
            <Link
              key={t.phone_e164}
              href="/clients"
              onClick={() => requestClientChat(t.phone_e164)}
              className="block rounded-xl border border-emerald-600/20 bg-emerald-600/5 px-3 py-2 transition-colors hover:bg-emerald-600/10"
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                {threadName(t)}
                <span className="text-[11px] font-normal text-muted-foreground">
                  <Ltr>{localPhone(t.phone_e164)}</Ltr>
                </span>
                <span className="ms-auto flex items-center gap-1 text-xs font-normal text-emerald-700 dark:text-emerald-300">
                  فتح والرد
                  <ChevronLeft className="h-4 w-4" />
                </span>
              </span>
              {t.last_preview && (
                <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                  {t.last_direction === 'out' ? 'نحن: ' : ''}
                  {t.last_preview}
                </span>
              )}
              {t.last_message_at && (
                <span className="mt-1 block text-[10px] text-muted-foreground">
                  <Ltr>{fmtDate(t.last_message_at)}</Ltr>
                </span>
              )}
            </Link>
          ))
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              العميل ما راسلنا بعد. ابدأ أنت المحادثة من رقم المكتب — أول رسالة تُرسل داخل قالب «متابعة» المعتمد،
              ورده يكمّل في نفس المحادثة.
            </p>
            <Button
              size="sm"
              onClick={open}
              disabled={start.isPending}
              className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
            >
              {start.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
              راسل العميل واتساب
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
