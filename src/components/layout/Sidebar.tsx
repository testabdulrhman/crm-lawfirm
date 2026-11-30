import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Sparkles,
  LayoutDashboard,
  Handshake,
  ListTodo,
  Users,
  BookUser,
  Inbox,
  MessageSquare,
  Mail,
  Settings,
  Scale,
  FileSignature,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  CalendarRange,
  MessagesSquare,
  MessageCircle,
  FolderOpen,
  Send,
  BarChart3,
  Lightbulb,
  LogOut,
  type LucideIcon,
  FileBadge,
  ChevronDown,
  Pin,
  PinOff,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { isMonitorPath } from '@/components/layout/MonitorShell'
import { useAuth } from '@/stores/auth'
import { useOfficeInfo } from '@/hooks/useSettings'
import { useCanViewOffice, useIsDirector } from '@/hooks/useIsDirector'
import { useNewChangeRequestsCount } from '@/hooks/useChangeRequests'
import { useIsCollaborator } from '@/hooks/useIsCollaborator'
import { UserAvatar } from '@/components/UserAvatar'
import { usePendingRequestsCount, useVisibleRequestsCount } from '@/hooks/useRequests'
import { usePendingOutgoingApprovalsCount } from '@/hooks/useOutgoingApprovals'
import { usePendingApplicationsCount } from '@/hooks/useStaffApplications'
import { useExpiringPOAsCount } from '@/hooks/usePOAs'
import { useUpcomingAppointmentsCount } from '@/hooks/useAppointments'
import { useMyOpenTasksCount } from '@/hooks/useTasks'
import { useMyReviewCount } from '@/hooks/useTaskRoom'
import { usePendingHrCount } from '@/hooks/useHrRequests'
import { useUnreadDiscussionsCount } from '@/hooks/useDiscussions'
import { useUnreadClientChatsCount } from '@/hooks/useClientChats'
import { fmtNumber } from '@/lib/format'

interface NavItem {
  label: string
  href: string
  icon: LucideIcon
  /** يظهر للمتعاون الخارجي؟ الافتراضي لا — فهو لا يرى المكتب */
  collab?: true
  /** للمدير وحده — يُخفى عن غيره */
  director?: true
  /** للموظف وحده (للمدير ما يقابله في «مركز المتابعة») */
  staffOnly?: true
  /** يظهر للموظف في القائمة الأساسية؛ وما سواه تحت «المزيد» (المدير يرى الكل) */
  primary?: true
  badge?:
    | 'pending_requests'
    | 'pending_applications'
    | 'expiring_poas'
    | 'upcoming_appointments'
    | 'pending_out_approvals'
    | 'my_open_tasks'
    | 'pending_hr'
    | 'unread_discussions'
    | 'unread_client_chats'
    | 'new_change_requests'
}

// أقسام التنقل: تجميع منطقي بدل قائمة طويلة مسطّحة.
//
// القائمة حسب الدور (مراجعة 2026-09-28: «احسه كثير بيانات بس شوي صعب»): ٢٤ عنصراً والموظفون
// يقضون ٧٠٪ من وقتهم في ثلاث صفحات. فالموظف يرى الأساسي (primary) — ما يفتحه فعلاً في سجل
// الاستخدام — والباقي تحت «المزيد» مطوياً، ويثبّت منه ما يحتاجه (يُحفظ في متصفحه). المدير يرى الكل.
const PINS_KEY = 'nav:pinned'
const MORE_KEY = 'nav:more-open'
const readPins = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(PINS_KEY) || '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* التخزين محجوب — يبقى الاختيار لهذه الجلسة */
  }
}

const isActive = (href: string, location: string) =>
  href === '/'
    ? location === '/'
    : location.startsWith(href) ||
      // طلبات التوظيف تبويب داخل الموظفين
      (href === '/team' && location.startsWith('/staff-applications')) ||
      // أقسام «مركز المتابعة» الأربعة
      (href === '/monitor' && isMonitorPath(location))

const navSections: { title?: string; items: NavItem[] }[] = [
  {
    items: [
      { label: 'لوحة التحكم', href: '/', icon: LayoutDashboard, collab: true, primary: true },
      { label: 'التقويم', href: '/calendar', icon: CalendarRange, collab: true, primary: true },
      { label: 'النقاشات', href: '/discussions', icon: MessagesSquare, badge: 'unread_discussions', collab: true, primary: true },
      // محادثات الواتساب مع العملاء — منفصلة عن النقاشات: ما يُكتب هنا يصل للعميل (2026-10-06)
      { label: 'واتساب', href: '/clients', icon: MessageCircle, badge: 'unread_client_chats', primary: true },
      // «الباحث»: بحث بالذكاء في الإنترنت والأنظمة وبيانات المكتب ومصادر الموظف (2026-10-16) — لا للمتعاون
      { label: 'الباحث', href: '/research', icon: Sparkles, primary: true },
    ],
  },
  {
    title: 'الأعمال',
    items: [
      { label: 'العقود', href: '/engagements', icon: Handshake },
      // «المشاريع» يوحّد القضايا والاستشارات واللوائح والتوثيق العقاري
      // (نموذج Matter — قرار 2026-08-21). المسارات القديمة تعمل للتفاصيل.
      { label: 'المشاريع', href: '/matters', icon: FolderOpen, collab: true, primary: true },
      { label: 'المهام', href: '/tasks', icon: ListTodo, badge: 'my_open_tasks', collab: true, primary: true },
      { label: 'الجلسات', href: '/sessions', icon: CalendarDays, collab: true, primary: true },
      { label: 'الوكالات', href: '/poa', icon: FileSignature, badge: 'expiring_poas', primary: true },
      {
        label: 'مواعيد العملاء',
        href: '/appointments',
        icon: CalendarClock,
        badge: 'upcoming_appointments',
      },
      {
        label: 'الصادر',
        href: '/outgoing',
        icon: Send,
        badge: 'pending_out_approvals',
        primary: true,
      },
    ],
  },
  {
    title: 'التواصل',
    items: [
      { label: 'العملاء', href: '/contacts', icon: BookUser },
      { label: 'الرسائل', href: '/inbox', icon: MessageSquare },
      { label: 'البريد', href: '/mail', icon: Mail },
      {
        label: 'الطلبات الواردة',
        href: '/requests',
        icon: Inbox,
        badge: 'pending_requests',
      },
    ],
  },
  {
    title: 'الإدارة',
    items: [
      // طلبات التوظيف صارت تبويباً داخل صفحة الموظفين — الشارة انتقلت هنا
      {
        label: 'الموظفون',
        href: '/team',
        icon: Users,
        badge: 'pending_applications',
      },
      // إجازة · استئذان · دوام عن بعد — الموظف يقدّم والمدير يعتمد
      { label: 'الإجازات والاستئذان', href: '/hr', icon: CalendarOff, badge: 'pending_hr' },
      { label: 'مستندات المكتب', href: '/office-documents', icon: FileBadge },
      { label: 'التقارير', href: '/reports', icon: BarChart3 },
      { label: 'الإعدادات', href: '/settings', icon: Settings },
      // «مركز المتابعة» للمدير: اقتراحات التعديل، وسجل الأخطاء، وسجل المساعد، ومراقبة الاتصالات — تبويب
      // واحد بتبويبات داخلية (طلب المدير 2026-10-08). والموظف يرى «اقتراحات التعديل» وحدها كما كانت.
      { label: 'مركز المتابعة', href: '/monitor', icon: Activity, director: true, badge: 'new_change_requests' },
      { label: 'اقتراحات التعديل', href: '/change-requests', icon: Lightbulb, staffOnly: true },
    ],
  },
]

/**
 * collapsed: أيقونات فقط (٧٢px) — طلب المدير 2026-10-17 «أبي أقدر أصغر السلايد اللي على اليمين».
 * التبديل على الحاسب وحده (onToggleCollapse)، والدرج في الجوال كامل دائماً.
 */
export function Sidebar({
  onNavigate, collapsed = false, onToggleCollapse,
}: { onNavigate?: () => void; collapsed?: boolean; onToggleCollapse?: () => void }) {
  const [location] = useLocation()
  const { teamMember, logout } = useAuth()
  const { data: office } = useOfficeInfo()
  const isDirector = useIsDirector()
  const isCollaborator = useIsCollaborator()
  const canViewOffice = useCanViewOffice()
  // الطلبات للمدير وراكان والمسند له وحده (2026-11-30): من لا طلب له لا يراها في القائمة
  const { data: visibleReqs } = useVisibleRequestsCount(!canViewOffice)
  const { data: pendingApprovals } = usePendingOutgoingApprovalsCount()
  const { data: pendingCount } = usePendingRequestsCount()
  const { data: pendingApps } = usePendingApplicationsCount()
  const { data: expiringPOAs } = useExpiringPOAsCount()
  const { data: upcomingAppts } = useUpcomingAppointmentsCount()
  const { data: myTasks } = useMyOpenTasksCount()
  // شارة المهام = المستحق عليّ + ما ينتظر اعتمادي
  const { data: myReviews } = useMyReviewCount()
  const { data: pendingHr } = usePendingHrCount(isDirector)
  const { data: unreadDisc } = useUnreadDiscussionsCount()
  const unreadClients = useUnreadClientChatsCount()
  // الشارة للمدير وحده: ما ينتظر النظر من اقتراحات الفريق
  const { data: newChangeReqs } = useNewChangeRequestsCount(isDirector)

  // القائمة المختصرة للموظف (لا المدير ولا المتعاون — فقائمته مختصرة أصلاً)
  const compact = !isDirector && !isCollaborator
  const [pins, setPins] = useState<string[]>(readPins)
  const [moreOpen, setMoreOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MORE_KEY) === '1'
    } catch {
      return false
    }
  })
  const togglePin = (href: string) => {
    const next = pins.includes(href) ? pins.filter((h) => h !== href) : [...pins, href]
    setPins(next)
    store(PINS_KEY, JSON.stringify(next))
  }
  const toggleMore = () => {
    setMoreOpen(!moreOpen)
    store(MORE_KEY, moreOpen ? '0' : '1')
  }

  const badgeOf = (item: NavItem): number =>
    item.badge === 'pending_requests'
      ? (pendingCount ?? 0)
      : item.badge === 'pending_applications'
        ? (pendingApps ?? 0)
        : item.badge === 'expiring_poas'
          ? (expiringPOAs ?? 0)
          : item.badge === 'upcoming_appointments'
            ? (upcomingAppts ?? 0)
            : item.badge === 'pending_out_approvals'
              ? (isDirector ? (pendingApprovals ?? 0) : 0)
              : item.badge === 'my_open_tasks'
                ? (myTasks ?? 0) + (myReviews ?? 0)
                : item.badge === 'pending_hr'
                  ? (isDirector ? (pendingHr ?? 0) : 0)
                  : item.badge === 'unread_discussions'
                    ? (unreadDisc ?? 0)
                    : item.badge === 'unread_client_chats'
                    ? unreadClients
                    : item.badge === 'new_change_requests'
                      ? (isDirector ? (newChangeReqs ?? 0) : 0)
                      : 0

  const visible = (items: NavItem[]) =>
    (isCollaborator ? items.filter((i) => i.collab) : items).filter(
      (i) =>
        (!i.director || isDirector) &&
        (!i.staffOnly || !isDirector) &&
        (i.href !== '/requests' || canViewOffice || (visibleReqs ?? 0) > 0)
    )
  const inMain = (i: NavItem) => !compact || !!i.primary || pins.includes(i.href)
  // ما تحت «المزيد» بأقسامه — وإن كانت الصفحة المفتوحة منه يُفتح تلقائياً فلا يضيع موضعها
  const moreSections = compact
    ? navSections
        .map((sec) => ({ title: sec.title, items: visible(sec.items).filter((i) => !inMain(i)) }))
        .filter((sec) => sec.items.length > 0)
    : []
  const moreItems = moreSections.flatMap((sec) => sec.items)
  const moreHasActive = moreItems.some((i) => isActive(i.href, location))
  const moreShown = moreOpen || moreHasActive
  const moreBadge = moreItems.reduce((n, i) => n + badgeOf(i), 0)

  const renderItem = (item: NavItem, opts: { pinnable?: 'pin' | 'unpin' } = {}) => {
    const active = isActive(item.href, location)
    const Icon = item.icon
    const badgeCount = badgeOf(item)
    const showBadge = !!item.badge && badgeCount > 0
    if (collapsed) {
      return (
        <Link
          key={item.href}
          href={item.href}
          onClick={onNavigate}
          title={item.label}
          aria-label={item.label}
          className={cn(
            'relative mx-auto flex h-10 w-10 items-center justify-center rounded-xl transition-colors',
            active ? 'bg-gold text-navy' : 'text-foreground/75 hover:bg-muted hover:text-foreground'
          )}
        >
          <Icon className="h-[18px] w-[18px]" />
          {showBadge && (
            <span className="absolute -left-1 -top-1 min-w-4 rounded-full bg-navy px-1 text-center text-[10px] font-bold leading-4 text-white tabular-nums dark:bg-gold dark:text-navy">
              {badgeCount > 99 ? '99+' : fmtNumber(badgeCount)}
            </span>
          )}
        </Link>
      )
    }
    return (
      <div key={item.href} className="group relative">
        <Link
          href={item.href}
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] transition-colors',
            active
              ? 'bg-gold font-semibold text-navy'
              : 'text-foreground/75 hover:bg-muted hover:text-foreground'
          )}
        >
          <Icon className="h-[17px] w-[17px] shrink-0" />
          <span className="flex-1 truncate">{item.label}</span>
          {showBadge && (
            <span
              className={cn(
                'min-w-5 rounded-md px-1.5 text-center text-[11px] font-bold tabular-nums',
                active ? 'bg-navy/15 text-navy' : 'bg-muted text-muted-foreground'
              )}
            >
              {fmtNumber(badgeCount)}
            </span>
          )}
        </Link>
        {opts.pinnable && (
          <button
            type="button"
            onClick={() => togglePin(item.href)}
            title={opts.pinnable === 'pin' ? 'ثبّت في القائمة' : 'أزل من القائمة'}
            aria-label={opts.pinnable === 'pin' ? `ثبّت ${item.label} في القائمة` : `أزل ${item.label} من القائمة`}
            className={cn(
              'absolute left-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100',
              showBadge && 'hidden'
            )}
          >
            {opts.pinnable === 'pin' ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
    )
  }

  return (
    <aside
      className={cn(
        'pt-safe pb-safe relative flex h-full flex-col bg-card text-foreground transition-[width] duration-200',
        collapsed ? 'w-[72px]' : 'w-64'
      )}
    >
      {/* الترويسة: الشعار على لوحة كحلية — يضمن وضوحه أياً كان تصميمه.
          زرّ التصغير داخل اللوحة: مربّع زجاجي بإطار ذهبي في زاويتها (اختيار المدير من ثلاثة نماذج، 2026-10-18)،
          والمصغّرة رمز الشعار الذهبي وعليه علامة توسيع — والمربّع كله يوسّع */}
      <div className="px-3 pb-4 pt-4">
        {collapsed ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            disabled={!onToggleCollapse}
            title="وسّع القائمة"
            aria-label="وسّع القائمة"
            className="group relative mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-navy transition-transform hover:scale-[1.04]"
          >
            <img src={`${import.meta.env.BASE_URL}brand/emblem-gold.png`} alt="" className="h-8 w-auto" />
            {onToggleCollapse && (
              <span className="absolute -bottom-1 -left-1 grid h-[18px] w-[18px] place-items-center rounded-md bg-gold text-navy shadow-sm ring-2 ring-card">
                <ChevronLeft className="h-3 w-3" strokeWidth={2.75} />
              </span>
            )}
          </button>
        ) : office?.logo_url ? (
          <div className="relative rounded-2xl bg-navy px-3 py-3">
            <img
              src={office.logo_url}
              alt="شعار المكتب"
              className="max-h-20 w-full object-contain"
            />
            {onToggleCollapse && <GlassToggle onClick={onToggleCollapse} />}
          </div>
        ) : (
          <div className="relative flex items-center gap-2.5 rounded-2xl bg-navy px-3 py-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/10">
              <Scale className="h-5 w-5 text-gold" />
            </span>
            <span className="truncate text-[15px] font-bold tracking-tight text-white">
              رضوان
            </span>
            {onToggleCollapse && <GlassToggle onClick={onToggleCollapse} />}
          </div>
        )}
      </div>

      {/* التنقل */}
      <nav className={cn('flex-1 overflow-y-auto pb-4', collapsed ? 'space-y-2 px-2' : 'space-y-4 px-3')}>
        {navSections.map((section, si) => {
          // المتعاون الخارجي: البنود الموسومة collab فقط، والأقسام التي تفرغ تُسقط
          const items = visible(section.items).filter(inMain)
          if (items.length === 0) return null
          return (
            <div key={si}>
              {collapsed ? (
                si > 0 && <div className="mx-3 mb-2 border-t border-border/60" />
              ) : section.title && !isCollaborator && (
                <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground/70">
                  {section.title}
                </p>
              )}
              <div className={collapsed ? 'space-y-1' : 'space-y-0.5'}>
                {items.map((item) =>
                  renderItem(item, compact && !item.primary ? { pinnable: 'unpin' } : {})
                )}
              </div>
            </div>
          )
        })}

        {moreItems.length > 0 && collapsed && (
          // المطويّة: «المزيد» يوسّع القائمة ويفتح أقسامه
          <button
            type="button"
            onClick={() => {
              if (!moreOpen) toggleMore()
              onToggleCollapse?.()
            }}
            title="المزيد"
            aria-label="المزيد"
            className="relative mx-auto flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <MoreHorizontal className="h-[18px] w-[18px]" />
            {moreBadge > 0 && <span className="absolute left-1.5 top-1.5 h-2 w-2 rounded-full bg-gold" />}
          </button>
        )}
        {moreItems.length > 0 && !collapsed && (
          <div>
            <button
              type="button"
              onClick={toggleMore}
              aria-expanded={moreShown}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', !moreShown && 'rotate-90')} />
              <span className="flex-1 text-start">المزيد</span>
              {!moreShown && moreBadge > 0 && (
                <span className="min-w-5 rounded-md bg-muted px-1.5 text-center text-[11px] font-bold tabular-nums">
                  {fmtNumber(moreBadge)}
                </span>
              )}
            </button>
            {moreShown && (
              <div className="mt-1 space-y-3">
                {moreSections.map((sec, i) => (
                  <div key={i}>
                    {sec.title && (
                      <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground/60">
                        {sec.title}
                      </p>
                    )}
                    <div className="space-y-0.5">
                      {sec.items.map((item) => renderItem(item, { pinnable: 'pin' }))}
                    </div>
                  </div>
                ))}
                <p className="px-3 text-[11px] leading-relaxed text-muted-foreground/70">
                  ثبّت ما تستعمله كثيراً بالدبوس ليظهر في قائمتك.
                </p>
              </div>
            )}
          </div>
        )}
      </nav>

      {/* المستخدم الحالي + خروج */}
      <div className={cn('border-t border-border/60', collapsed ? 'px-2 py-3' : 'p-3')}>
        {collapsed ? (
          <div className="flex flex-col items-center gap-2">
            <Link href={teamMember?.id ? `/team/${teamMember.id}` : '/'} onClick={onNavigate} title={teamMember?.name ?? 'ملفي'} className="rounded-full">
              <UserAvatar member={teamMember} className="h-8 w-8" />
            </Link>
            <button
              onClick={() => logout()}
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <LogOut className="h-[18px] w-[18px]" />
            </button>
          </div>
        ) : (
        <div className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
          {/* الاسم يفتح ملف الموظف نفسه — بياناته ومرفقاته وإجازاته (لا «صفحتي» في الويب) */}
          <Link
            href={teamMember?.id ? `/team/${teamMember.id}` : '/'}
            onClick={onNavigate}
            title="ملفي"
            className="-m-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-muted"
          >
            <UserAvatar member={teamMember} className="h-8 w-8 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-foreground">
                {teamMember?.name ?? 'مستخدم'}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {teamMember?.role ?? '—'}
              </p>
            </div>
          </Link>
          <button
            onClick={() => logout()}
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LogOut className="h-[18px] w-[18px]" />
          </button>
        </div>
        )}
      </div>
    </aside>
  )
}

/** زرّ التصغير داخل لوحة الشعار: زجاجي بإطار ذهبي، يمتلئ ذهباً عند التمرير */
function GlassToggle({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="صغّر القائمة"
      aria-label="صغّر القائمة"
      className="absolute left-2 top-2 grid h-[26px] w-[26px] place-items-center rounded-[9px] border border-gold/35 bg-white/10 text-gold transition-colors hover:bg-gold hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
    >
      <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.5} />
    </button>
  )
}
