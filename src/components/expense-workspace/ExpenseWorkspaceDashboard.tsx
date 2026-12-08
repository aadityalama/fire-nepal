"use client";

import {
  ArrowLeft,
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ExpenseWorkspaceCalendar } from "@/components/expense-workspace/ExpenseWorkspaceCalendar";
import { FinanceCategoryPicker } from "@/components/finance/FinanceCategoryPicker";
import {
  buildCommandCenterInsights,
  buildNotifications,
  buildUpcomingBuckets,
  categoryIcon,
  formatDisplayDate,
  formatExpenseRepeatReminder,
  formatNpr,
  getDueDate,
  getExpenseStatus,
  matchesFilter,
  matchesSearch,
  NOTIFICATION_DOT,
  sortByDueDate,
  STATUS_STYLES,
  upcomingPaymentsTotal,
  type ExpenseFilter,
} from "@/components/expense-workspace/expense-workspace-utils";
import { fetchBudgetRecords } from "@/lib/budget/budget-api";
import { computeBudgetPlannerMonthlyTotal } from "@/lib/budget/monthly-total";
import {
  aggregateExpenseDashboard,
  buildExpenseReportingPeriod,
  currentExpenseMonthKey,
  shiftExpenseMonthKey,
  type ExpenseReportingPeriodMode,
} from "@/lib/expense-workspace/expense-dashboard-analytics";
import { DEFAULT_FINANCE_CATEGORY_ID, getFinanceCategoryLabel, normalizeFinanceCategory } from "@/lib/finance/categories";
import {
  loadExpenseWorkspaceUiState,
  saveExpenseWorkspaceUiState,
  type ExpenseReminderTiming,
  type ExpenseRepeat,
  type ExpenseWorkspaceMeta,
  type ExpenseWorkspaceNotification,
} from "@/lib/expense-workspace-ui";
import type { Expense, RoommateProfile } from "@/lib/expense-utils";
import { useFireTheme } from "@/contexts/FireThemeContext";

const ExpenseMonthlyBreakdownChart = dynamic(
  () =>
    import("@/components/expense-workspace/ExpenseMonthlyBreakdownChart").then(
      (mod) => mod.ExpenseMonthlyBreakdownChart,
    ),
  { ssr: false, loading: () => null },
);

const FILTERS: ExpenseFilter[] = ["All", "Today", "This Week", "This Month", "Upcoming", "Recurring"];

const PAYMENT_METHOD_OPTIONS = [
  "Bank Transfer",
  "Cash",
  "eSewa",
  "Khalti",
  "Card",
  "Other",
] as const;

const REPEAT_OPTIONS: Array<{ id: ExpenseRepeat; label: string }> = [
  { id: "Never", label: "None" },
  { id: "Daily", label: "Daily" },
  { id: "Weekly", label: "Weekly" },
  { id: "Monthly", label: "Monthly" },
  { id: "Yearly", label: "Yearly" },
];

const DONUT_COLORS = ["#bef264", "#34d399", "#2dd4bf", "#67e8f9", "#a3e635", "#4ade80", "#fde047", "#fb923c"];

const INSIGHT_TONE: Record<string, string> = {
  positive: "border-emerald-300/25 bg-emerald-500/12 text-emerald-50",
  warning: "border-amber-300/30 bg-amber-500/12 text-amber-50",
  neutral: "border-white/10 bg-white/[0.05] text-emerald-50",
  info: "border-sky-300/25 bg-sky-500/12 text-sky-50",
};

const PRIORITY_STYLES = {
  high: "border-red-300/35 bg-red-500/15 text-red-100",
  medium: "border-amber-300/35 bg-amber-400/15 text-amber-100",
  low: "border-sky-300/30 bg-sky-500/12 text-sky-100",
} as const;

/** Silent defaults when Account / Due Date / advanced reminder timing are not collected in the UI. */
const DEFAULT_WORKSPACE_ACCOUNT = "Personal";
const DEFAULT_PAYMENT_METHOD = "Bank Transfer";
const DEFAULT_REMINDER_TIMING: ExpenseReminderTiming = "On Due Date";
const DEFAULT_REMINDER_TIME = "09:00";

type WorkspaceForm = {
  title: string;
  amount: string;
  category: string;
  expenseDate: string;
  paymentMethod: string;
  repeat: ExpenseRepeat;
  notes: string;
};

function emptyForm(today: string): WorkspaceForm {
  return {
    title: "",
    amount: "",
    category: DEFAULT_FINANCE_CATEGORY_ID,
    expenseDate: today,
    paymentMethod: DEFAULT_PAYMENT_METHOD,
    repeat: "Never",
    notes: "",
  };
}

export type ExpenseWorkspaceDashboardProps = {
  expenses: Expense[];
  members: string[];
  profiles: Record<string, RoommateProfile>;
  selectedMonthKey: string;
  hydrated: boolean;
  /** Bumps when workspace meta is persisted so dashboard totals refresh immediately. */
  metaRevision?: number;
  budgetError?: string | null;
  onAddExpense: () => void;
  onEditExpense: (expense: Expense) => void;
  onDeleteExpense: (expense: Expense) => void;
  onDuplicateExpense: (expense: Expense) => void;
  onSaveWorkspaceMeta: (expenseId: number, meta: ExpenseWorkspaceMeta) => void;
  onMarkPaid: (expenseId: number, paidAt: string) => void | Promise<void>;
  onUnmarkPaid?: (expenseId: number) => void | Promise<void>;
  onOpenLegacyAnalytics: () => void;
  onOpenLegacyHistory: () => void;
  onSubmitWorkspaceExpense: (payload: {
    title: string;
    amountNpr: number;
    category: string;
    expenseDate: string;
    dueDate: string;
    account: string;
    paymentMethod: string;
    repeat: ExpenseRepeat;
    notes: string;
    reminderEnabled: boolean;
    reminderTiming: ExpenseReminderTiming;
    reminderTime: string;
    reminderEmail: boolean;
  }) => void | Promise<void>;
};

export function ExpenseWorkspaceDashboard({
  expenses,
  members: _members,
  profiles: _profiles,
  selectedMonthKey,
  hydrated,
  metaRevision = 0,
  budgetError = null,
  onAddExpense: _onAddExpense,
  onEditExpense,
  onDeleteExpense,
  onDuplicateExpense,
  onSaveWorkspaceMeta: _onSaveWorkspaceMeta,
  onMarkPaid,
  onUnmarkPaid,
  onOpenLegacyAnalytics,
  onOpenLegacyHistory,
  onSubmitWorkspaceExpense,
}: ExpenseWorkspaceDashboardProps) {
  void _members;
  void _profiles;
  void _onAddExpense;
  void _onSaveWorkspaceMeta;
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const todayIso = new Date().toISOString().slice(0, 10);
  const [readNotificationIds, setReadNotificationIds] = useState(
    () => loadExpenseWorkspaceUiState().readNotificationIds,
  );
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ExpenseFilter>("All");
  const [registerOpen, setRegisterOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [detailExpense, setDetailExpense] = useState<Expense | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [form, setForm] = useState<WorkspaceForm>(() => emptyForm(todayIso));
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(todayIso);
  const [chartsReady, setChartsReady] = useState(false);
  const [monthlyBudgetTotal, setMonthlyBudgetTotal] = useState<number | null>(null);
  const [budgetLoaded, setBudgetLoaded] = useState(false);
  const [budgetFetchError, setBudgetFetchError] = useState<string | null>(null);
  const [periodMode, setPeriodMode] = useState<ExpenseReportingPeriodMode>("monthly");
  const [reportingMonthKey, setReportingMonthKey] = useState(
    () => selectedMonthKey || currentExpenseMonthKey(),
  );
  const [reportingYear, setReportingYear] = useState(() => {
    const key = selectedMonthKey || currentExpenseMonthKey();
    return Number(key.slice(0, 4)) || new Date().getFullYear();
  });
  const [statusActionPending, setStatusActionPending] = useState(false);
  const [localMetaEpoch, setLocalMetaEpoch] = useState(0);
  const metaSyncKey = `${metaRevision}:${localMetaEpoch}:${expenses.map((expense) => expense.id).join(",")}`;
  const uiState = useMemo(() => {
    void metaSyncKey;
    return loadExpenseWorkspaceUiState();
  }, [metaSyncKey]);

  useEffect(() => {
    saveExpenseWorkspaceUiState({
      ...uiState,
      readNotificationIds,
    });
  }, [uiState, readNotificationIds]);

  useEffect(() => {
    const id = window.setTimeout(() => setChartsReady(true), 480);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    let alive = true;
    void fetchBudgetRecords()
      .then((records) => {
        if (!alive) return;
        const total = computeBudgetPlannerMonthlyTotal(records);
        setMonthlyBudgetTotal(records.length > 0 ? total : null);
        setBudgetFetchError(null);
        setBudgetLoaded(true);
      })
      .catch((error) => {
        if (!alive) return;
        setMonthlyBudgetTotal(null);
        setBudgetLoaded(true);
        setBudgetFetchError(error instanceof Error ? error.message : "Could not load budget");
      });
    return () => {
      alive = false;
    };
  }, [expenses.length, metaRevision]);

  const metaMap = uiState.meta;
  const reportingPeriod = useMemo(
    () =>
      buildExpenseReportingPeriod({
        mode: periodMode,
        monthKey: reportingMonthKey,
        year: reportingYear,
      }),
    [periodMode, reportingMonthKey, reportingYear],
  );

  const dashboard = useMemo(
    () =>
      aggregateExpenseDashboard({
        expenses,
        metaMap,
        period: reportingPeriod,
        monthlyBudgetNpr: monthlyBudgetTotal,
        now: new Date(),
        hasLoaded: hydrated && budgetLoaded,
      }),
    [expenses, metaMap, reportingPeriod, monthlyBudgetTotal, hydrated, budgetLoaded],
  );

  const notifications = useMemo(() => buildNotifications(expenses, metaMap), [expenses, metaMap]);
  const unreadCount = notifications.filter((item) => !readNotificationIds.includes(item.id)).length;

  /** Expense Register searches full history — independent of dashboard reporting period. */
  const filteredExpenses = useMemo(() => {
    return sortByDueDate(expenses, metaMap).filter(
      (expense) => matchesFilter(expense, metaMap[expense.id], filter) && matchesSearch(expense, metaMap[expense.id], search),
    );
  }, [expenses, metaMap, filter, search]);

  const upcomingBuckets = useMemo(() => buildUpcomingBuckets(expenses, metaMap), [expenses, metaMap]);
  const dueNext7 = useMemo(() => upcomingPaymentsTotal(expenses, metaMap, 7), [expenses, metaMap]);

  const upcomingThisWeekCount = useMemo(() => {
    return expenses.filter((expense) => {
      const meta = metaMap[expense.id];
      if (meta?.paidAt || meta?.cancelled) return false;
      const status = getExpenseStatus(expense, meta);
      return status.remainingDays >= 0 && status.remainingDays <= 7;
    }).length;
  }, [expenses, metaMap]);

  const insightCategories = useMemo(
    () => dashboard.categoryBreakdown.map((item) => ({ category: item.category, total: item.totalNpr })),
    [dashboard.categoryBreakdown],
  );

  const commandInsights = useMemo(
    () =>
      buildCommandCenterInsights({
        expenses,
        metaMap,
        selectedMonthKey: reportingPeriod.mode === "monthly" ? reportingPeriod.monthKey : reportingMonthKey,
        // MoM / category insights use paid cash outflows; budget-usage insight uses applicable spend.
        monthTotal: dashboard.totalPaidCashOutflowsNpr,
        categories: insightCategories,
        budgetTotalMonthly:
          reportingPeriod.mode === "monthly" ? monthlyBudgetTotal : null,
        budgetUsagePercent: dashboard.budgetUsagePercent,
        upcomingThisWeekCount,
      }),
    [
      expenses,
      metaMap,
      reportingPeriod,
      reportingMonthKey,
      dashboard.totalPaidCashOutflowsNpr,
      dashboard.budgetUsagePercent,
      insightCategories,
      monthlyBudgetTotal,
      upcomingThisWeekCount,
    ],
  );

  const categoryDonutStops = useMemo(() => {
    const total = dashboard.totalPaidCashOutflowsNpr;
    const categories = dashboard.categoryBreakdown;
    if (total <= 0 || categories.length === 0) return "rgba(255,255,255,0.12) 0% 100%";
    let cursor = 0;
    const stops: string[] = [];
    for (let i = 0; i < categories.length; i += 1) {
      const item = categories[i]!;
      const start = (cursor / total) * 100;
      cursor += item.totalNpr;
      const end = (cursor / total) * 100;
      stops.push(`${DONUT_COLORS[i % DONUT_COLORS.length]} ${start}% ${end}%`);
    }
    return stops.join(", ");
  }, [dashboard.categoryBreakdown, dashboard.totalPaidCashOutflowsNpr]);

  function markNotificationRead(id: string) {
    setReadNotificationIds((current) => (current.includes(id) ? current : [...current, id]));
  }

  function openDetail(expense: Expense) {
    setDetailExpense(expense);
  }

  function refreshMetaFromStorage() {
    setLocalMetaEpoch((value) => value + 1);
  }

  async function handleMarkPaid(expense: Expense) {
    const paidAt = new Date().toISOString().slice(0, 10);
    setStatusActionPending(true);
    try {
      await Promise.resolve(onMarkPaid(expense.id, paidAt));
      refreshMetaFromStorage();
      setDetailExpense(null);
    } finally {
      setStatusActionPending(false);
    }
  }

  async function handleUnmarkPaid(expense: Expense) {
    if (!onUnmarkPaid) return;
    setStatusActionPending(true);
    try {
      await Promise.resolve(onUnmarkPaid(expense.id));
      refreshMetaFromStorage();
      setDetailExpense(null);
    } finally {
      setStatusActionPending(false);
    }
  }

  function openAdd() {
    if (savePending) return;
    setForm(emptyForm(todayIso));
    setAddOpen(true);
  }

  /** Prefill reusable fields only — never copies id, paidAt, receipt, or other txn metadata. */
  function openRecordAgain(expense: Expense) {
    if (savePending) return;
    const meta = metaMap[expense.id];
    const paymentMethod = meta?.paymentMethod?.trim() || DEFAULT_PAYMENT_METHOD;
    setForm({
      title: expense.title,
      amount: String(expense.amount),
      category: normalizeFinanceCategory(expense.category),
      expenseDate: todayIso,
      paymentMethod,
      repeat: "Never",
      notes: "",
    });
    setDetailExpense(null);
    setAddOpen(true);
  }

  async function handleSaveExpense() {
    if (savePending) return;
    const amountNpr = Number(form.amount.replace(/[^\d.]/g, "")) || 0;
    if (!form.title.trim() || !amountNpr) return;
    const expenseDate = form.expenseDate || todayIso;
    const repeat = form.repeat ?? "Never";
    const reminderEnabled = repeat !== "Never";
    const paymentMethod = form.paymentMethod.trim() || DEFAULT_PAYMENT_METHOD;
    setSavePending(true);
    try {
      await Promise.resolve(
        onSubmitWorkspaceExpense({
          title: form.title.trim(),
          amountNpr,
          category: normalizeFinanceCategory(form.category),
          expenseDate,
          dueDate: expenseDate,
          account: DEFAULT_WORKSPACE_ACCOUNT,
          paymentMethod,
          repeat,
          notes: form.notes,
          reminderEnabled,
          reminderTiming: DEFAULT_REMINDER_TIMING,
          reminderTime: DEFAULT_REMINDER_TIME,
          reminderEmail: false,
        }),
      );
      setAddOpen(false);
      setForm(emptyForm(todayIso));
    } catch {
      /* Parent shows the Supabase error toast. */
    } finally {
      setSavePending(false);
    }
  }

  function selectPeriodMode(mode: ExpenseReportingPeriodMode) {
    setPeriodMode(mode);
    if (mode === "yearly") {
      setReportingYear(Number(reportingMonthKey.slice(0, 4)) || new Date().getFullYear());
    }
  }

  function selectMonthFromBreakdown(monthKey: string) {
    setPeriodMode("monthly");
    setReportingMonthKey(monthKey);
    setReportingYear(Number(monthKey.slice(0, 4)) || reportingYear);
  }

  const metricsLoading = !hydrated || !budgetLoaded;
  const metricsFailed = Boolean(budgetError || budgetFetchError);

  const overviewCards = [
    {
      emoji: "💸",
      label: "Total Paid",
      value: metricsLoading ? "…" : formatNpr(dashboard.totalPaidCashOutflowsNpr),
      hint: metricsLoading ? "Loading" : reportingPeriod.label,
    },
    {
      emoji: "📊",
      label: "Daily Average",
      value: metricsLoading ? "…" : formatNpr(dashboard.dailyAverageNpr),
      hint: metricsLoading ? "Loading" : `${dashboard.dailyAverageDays} day basis`,
    },
    {
      emoji: "🧾",
      label: "Paid Txns",
      value: metricsLoading ? "…" : String(dashboard.paidTransactionCount),
      hint: metricsLoading
        ? "Loading"
        : `${dashboard.pendingPaymentsCount} pending · ${dashboard.overduePaymentsCount} overdue`,
    },
    {
      emoji: "📈",
      label: "Budget Usage",
      value: metricsLoading
        ? "…"
        : metricsFailed
          ? "Unavailable"
          : periodMode === "all_time"
            ? "N/A for All Time"
            : dashboard.budgetUsagePercent == null
              ? "No budget linked"
              : `${dashboard.budgetUsagePercent}%`,
      hint:
        periodMode === "all_time"
          ? "Use Monthly/Yearly for budget %"
          : periodMode === "yearly" && dashboard.yearlyBudgetIsEstimate
            ? "Yearly budget estimate"
            : "Budget-applicable paid",
      muted: !metricsLoading && (metricsFailed || dashboard.budgetUsagePercent == null || periodMode === "all_time"),
    },
    {
      emoji: "💰",
      label: "Remaining Budget",
      value: metricsLoading
        ? "…"
        : metricsFailed
          ? "Unavailable"
          : periodMode === "all_time"
            ? "N/A for All Time"
            : dashboard.remainingBudgetNpr == null
              ? "No budget linked"
              : formatNpr(dashboard.remainingBudgetNpr),
      hint:
        periodMode === "all_time"
          ? "Use Monthly/Yearly vs planner"
          : dashboard.monthlyBudgetNpr != null
            ? `Planner monthly ${formatNpr(dashboard.monthlyBudgetNpr)}`
            : "Link Budget Planner",
      muted: !metricsLoading && (metricsFailed || dashboard.remainingBudgetNpr == null || periodMode === "all_time"),
    },
  ] as const;

  return (
    <main
      className={`min-h-screen max-w-[100vw] overflow-x-clip px-4 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] pt-[calc(0.85rem+env(safe-area-inset-top,0px))] text-white sm:px-6 lg:px-8 ${
        light ? "bg-[#06291f]" : "bg-[#020806]"
      }`}
    >
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
        <div className="absolute -left-24 top-8 h-72 w-72 rounded-full bg-emerald-400/18 blur-3xl" />
        <div className="absolute -right-24 top-52 h-80 w-80 rounded-full bg-lime-300/12 blur-3xl" />
      </div>

      <div className="relative mx-auto flex w-full max-w-lg flex-col gap-3.5 lg:max-w-6xl lg:gap-4">
        <header className="flex items-center justify-between gap-3">
          <Link
            href="/finance"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 text-xs font-black text-emerald-50 backdrop-blur-xl"
          >
            <ArrowLeft size={15} /> Finance
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              className="relative grid min-h-[48px] min-w-[48px] place-items-center rounded-full border border-white/10 bg-white/[0.06] text-emerald-50 backdrop-blur-xl"
              aria-label="Notifications"
            >
              <Bell size={20} />
              {unreadCount > 0 ? (
                <span className="absolute -right-1 -top-1 grid h-5 min-w-[20px] place-items-center rounded-full bg-red-500 px-1 text-[10px] font-black text-white">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-gradient-to-r from-emerald-300 to-lime-300 px-4 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/20 active:scale-95"
            >
              <Plus size={18} /> Add Expense
            </button>
          </div>
        </header>

        <section className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-100/45">FIRE Nepal</p>
          <h1 className="mt-1 text-[1.85rem] font-black tracking-[-0.05em] text-white sm:text-[2.2rem]">
            Expense Command Center
          </h1>
          <p className="mt-1 max-w-2xl text-sm font-semibold leading-relaxed text-emerald-100/58">
            Track spending, bills, subscriptions and upcoming payments.
          </p>
        </section>

        <section className="rounded-[1.5rem] border border-emerald-300/20 bg-gradient-to-br from-emerald-400/14 via-white/[0.05] to-lime-300/10 p-3.5 backdrop-blur-xl sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/55">Reporting Period</p>
            <p className="text-xs font-bold text-lime-100">{reportingPeriod.label}</p>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {(
              [
                ["monthly", "Monthly"],
                ["yearly", "Yearly"],
                ["all_time", "All Time"],
              ] as const
            ).map(([mode, label]) => {
              const selected = periodMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => selectPeriodMode(mode)}
                  className={`min-h-[44px] rounded-2xl border px-2 text-xs font-black transition active:scale-[0.98] sm:text-sm ${
                    selected
                      ? "border-lime-300/50 bg-gradient-to-r from-emerald-300 to-lime-300 text-emerald-950 shadow-md"
                      : "border-white/10 bg-white/[0.04] text-emerald-100/70"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {periodMode === "monthly" ? (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/20 px-2 py-2">
              <button
                type="button"
                onClick={() => {
                  const next = shiftExpenseMonthKey(reportingMonthKey, -1);
                  setReportingMonthKey(next);
                  setReportingYear(Number(next.slice(0, 4)));
                }}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-lime-100 transition active:bg-white/10"
                aria-label="Previous month"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="min-w-0 flex-1 text-center">
                <p className="truncate text-sm font-black text-white">{reportingPeriod.label}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-emerald-100/50">Paid expenses by expense date</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = shiftExpenseMonthKey(reportingMonthKey, 1);
                  setReportingMonthKey(next);
                  setReportingYear(Number(next.slice(0, 4)));
                }}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-lime-100 transition active:bg-white/10"
                aria-label="Next month"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          ) : null}
          {periodMode === "yearly" ? (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/20 px-2 py-2">
              <button
                type="button"
                onClick={() => setReportingYear((year) => year - 1)}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-lime-100 transition active:bg-white/10"
                aria-label="Previous year"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="min-w-0 flex-1 text-center">
                <p className="truncate text-sm font-black text-white">January – December {reportingYear}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-emerald-100/50">
                  {dashboard.yearlyBudgetIsEstimate ? "Budget estimate when history missing" : "Yearly paid totals"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportingYear((year) => year + 1)}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-lime-100 transition active:bg-white/10"
                aria-label="Next year"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          ) : null}
          {periodMode === "all_time" ? (
            <p className="mt-3 rounded-2xl border border-white/10 bg-black/20 px-3 py-3 text-center text-xs font-semibold text-emerald-100/60">
              Showing all historical paid expenses · Expense Register search/filters stay independent
            </p>
          ) : null}
        </section>

        {metricsFailed ? (
          <div className="rounded-[1.35rem] border border-amber-300/30 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-50">
            Budget metrics unavailable{budgetFetchError || budgetError ? `: ${budgetFetchError || budgetError}` : ""}. Paid
            expense totals below still reflect the selected period.
          </div>
        ) : null}

        <section className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
          {overviewCards.map((card) => (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-[1.35rem] border border-white/10 bg-white/[0.055] p-3.5 backdrop-blur-xl sm:p-4"
            >
              <p className="text-[11px] font-black uppercase tracking-[0.12em] text-emerald-100/50">
                <span className="mr-1" aria-hidden>
                  {card.emoji}
                </span>
                {card.label}
              </p>
              <p
                className={`mt-2 text-base font-black tracking-tight sm:text-lg ${
                  "muted" in card && card.muted ? "text-emerald-100/55" : "text-white"
                }`}
              >
                {card.value}
              </p>
              {"hint" in card && card.hint ? (
                <p className="mt-1 text-[10px] font-semibold leading-snug text-emerald-100/45">{card.hint}</p>
              ) : null}
            </motion.div>
          ))}
        </section>

        {(dashboard.investmentTransferNpr > 0 ||
          dashboard.emergencyContributionNpr > 0 ||
          dashboard.savingsTransferNpr > 0) &&
        !metricsLoading ? (
          <section className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-100/45">Investment transfers</p>
              <p className="mt-1 text-sm font-black text-lime-100">{formatNpr(dashboard.investmentTransferNpr)}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-100/45">Emergency fund</p>
              <p className="mt-1 text-sm font-black text-lime-100">{formatNpr(dashboard.emergencyContributionNpr)}</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-100/45">Savings transfers</p>
              <p className="mt-1 text-sm font-black text-lime-100">{formatNpr(dashboard.savingsTransferNpr)}</p>
            </div>
          </section>
        ) : null}

        <section className="rounded-[1.65rem] border border-white/10 bg-white/[0.055] p-4 backdrop-blur-xl sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black uppercase tracking-[0.16em] text-emerald-100/55">Spending by Category</h2>
              <p className="mt-1 text-xs font-semibold text-emerald-100/45">
                {reportingPeriod.label} · paid only · NPR-normalized
              </p>
            </div>
            <button type="button" onClick={onOpenLegacyAnalytics} className="text-xs font-black text-lime-200">
              Full analytics
            </button>
          </div>
          {metricsLoading ? (
            <p className="py-6 text-center text-sm font-semibold text-emerald-100/55">Loading category analytics…</p>
          ) : dashboard.categoryBreakdown.length === 0 ? (
            <p className="py-6 text-center text-sm font-semibold text-emerald-100/55">
              No paid spending recorded for {reportingPeriod.label}.
            </p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
              <div
                className="relative mx-auto grid h-36 w-36 place-items-center rounded-full sm:mx-0 sm:h-40 sm:w-40"
                style={{ background: `conic-gradient(${categoryDonutStops})` }}
                aria-label="Spending by category chart"
              >
                <div className="grid h-[6.6rem] w-[6.6rem] place-items-center rounded-full bg-[#063326] shadow-[inset_0_0_28px_rgba(0,0,0,0.35)] sm:h-[7.35rem] sm:w-[7.35rem]">
                  <div className="text-center">
                    <p className="text-lg font-black tracking-tight text-white sm:text-xl">
                      {formatNpr(dashboard.totalPaidCashOutflowsNpr)}
                    </p>
                    <p className="text-[10px] font-black uppercase tracking-[0.14em] text-emerald-100/55">Paid</p>
                  </div>
                </div>
              </div>
              <div className="min-w-0 space-y-2.5">
                {dashboard.categoryBreakdown.slice(0, 6).map((item, index) => {
                  const share = Math.round(item.shareOfCashOutflows * 100);
                  return (
                    <div key={item.category} className="flex min-w-0 items-center gap-3">
                      <span
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-lg"
                        style={{ backgroundColor: `${DONUT_COLORS[index % DONUT_COLORS.length]}22` }}
                      >
                        {categoryIcon(item.category)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <p className="truncate text-sm font-black text-white">{getFinanceCategoryLabel(item.category)}</p>
                          <p className="shrink-0 text-xs font-black text-lime-100">{share}%</p>
                        </div>
                        <p className="mt-0.5 text-xs font-bold tabular-nums text-emerald-100/60">
                          {formatNpr(item.totalNpr)} · {item.transactionCount} txn
                          {item.transactionCount === 1 ? "" : "s"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {upcomingBuckets.length > 0 ? (
          <section className="rounded-[1.65rem] border border-emerald-200/15 bg-gradient-to-br from-emerald-500/20 via-emerald-950/85 to-[#03110d] p-4 shadow-[0_24px_80px_-40px_rgba(16,185,129,0.55)] sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/55">Upcoming Payments</p>
                <p className="mt-1 text-sm font-semibold text-emerald-100/65">Bills, subscriptions and due items</p>
              </div>
              <span className="rounded-full bg-lime-300/14 px-3 py-1 text-xs font-black text-lime-100">{formatNpr(dueNext7)}</span>
            </div>
            <div className="space-y-3">
              {upcomingBuckets.map((bucket) => (
                <div key={bucket.label}>
                  <p className="mb-2 text-xs font-black uppercase tracking-[0.14em] text-emerald-100/50">{bucket.label}</p>
                  <div className="space-y-2">
                    {bucket.items.map(({ expense, meta, status }) => {
                      const isRecurring = Boolean(meta?.repeat && meta.repeat !== "Never");
                      const priority =
                        status.tone === "overdue" || status.tone === "today"
                          ? "high"
                          : status.tone === "tomorrow"
                            ? "medium"
                            : "low";
                      return (
                        <button
                          key={expense.id}
                          type="button"
                          onClick={() => openDetail(expense)}
                          className="flex w-full min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] px-3.5 py-3 text-left transition active:scale-[0.99] sm:px-4"
                        >
                          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400/90 to-lime-300 text-xl">
                            {categoryIcon(expense.category)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <p className="truncate text-sm font-black text-white">{expense.title}</p>
                              <p className="shrink-0 text-sm font-black text-lime-100">{formatNpr(expense.amount)}</p>
                            </div>
                            <p className="mt-0.5 truncate text-xs font-semibold text-emerald-100/55">
                              {getFinanceCategoryLabel(expense.category)} · {status.remainingLabel}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {isRecurring ? (
                                <span className="rounded-full border border-violet-300/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.1em] text-violet-100">
                                  Recurring
                                </span>
                              ) : null}
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.1em] ${PRIORITY_STYLES[priority]}`}
                              >
                                {priority === "high" ? "Priority" : priority === "medium" ? "Soon" : "Planned"}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="overflow-hidden rounded-[1.65rem] border border-emerald-300/20 bg-gradient-to-br from-white/[0.07] via-emerald-500/10 to-lime-300/8 backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setRegisterOpen((open) => !open)}
            aria-expanded={registerOpen}
            className="flex w-full items-center gap-3 px-4 py-4 text-left transition active:bg-white/[0.03] sm:px-5"
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-300 to-lime-300 text-emerald-950 shadow-md">
              <FileText size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-black text-white">Expense Register</h2>
                <span className="rounded-full border border-lime-300/30 bg-lime-300/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] text-lime-100">
                  {hydrated ? expenses.length : "…"} records
                </span>
              </div>
              <p className="mt-0.5 text-xs font-semibold text-emerald-100/55">Manage and record your expenses</p>
            </div>
            <motion.span
              animate={{ rotate: registerOpen ? 180 : 0 }}
              transition={{ duration: 0.22 }}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.06] text-lime-100"
              aria-hidden
            >
              <ChevronDown size={18} />
            </motion.span>
          </button>

          <AnimatePresence initial={false}>
            {registerOpen ? (
              <motion.div
                key="expense-register-body"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="border-t border-white/10 px-3 pb-4 pt-3 sm:px-4">
                  <p className="mb-3 px-1 text-[11px] font-semibold text-emerald-100/45">
                    Register search &amp; filters · full expense history · independent of reporting period (
                    {reportingPeriod.label})
                  </p>

                  <div className="rounded-[1.35rem] border border-white/10 bg-white/[0.045] p-3">
                    <label className="flex min-h-[48px] items-center gap-3 rounded-2xl border border-emerald-300/15 bg-emerald-300/8 px-3.5">
                      <Search size={17} className="shrink-0 text-lime-200" />
                      <input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search expenses, categories, merchant, notes..."
                        className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-white outline-none placeholder:text-emerald-100/35"
                      />
                    </label>
                    <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {FILTERS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setFilter(chip)}
                          className={`shrink-0 rounded-full px-3 py-2 text-xs font-black transition active:scale-[0.98] ${
                            filter === chip
                              ? "bg-gradient-to-r from-emerald-300 to-lime-300 text-emerald-950 shadow-md"
                              : "border border-white/10 bg-white/[0.04] text-emerald-100/70"
                          }`}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mb-2 mt-4 flex flex-wrap items-center justify-between gap-2 px-1">
                    <h3 className="text-sm font-black uppercase tracking-[0.16em] text-emerald-100/55">
                      Expense Records
                    </h3>
                    <span className="text-xs font-bold text-emerald-100/45">
                      {filteredExpenses.length} shown
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {!hydrated ? (
                      <div className="rounded-[1.35rem] border border-white/10 bg-white/[0.04] p-5 text-center text-sm font-semibold text-emerald-100/50">
                        Loading expense workspace...
                      </div>
                    ) : expenses.length === 0 ? (
                      <div className="rounded-[1.5rem] border border-dashed border-emerald-300/25 bg-gradient-to-br from-white/[0.06] via-emerald-400/10 to-lime-300/10 px-5 py-8 text-center">
                        <div className="mx-auto grid h-16 w-16 place-items-center rounded-[1.25rem] bg-gradient-to-br from-emerald-300/25 to-lime-300/20 text-3xl shadow-lg shadow-emerald-500/10">
                          🧾
                        </div>
                        <h3 className="mt-4 text-lg font-black tracking-tight text-white">No expenses recorded yet.</h3>
                        <p className="mx-auto mt-2 max-w-xs text-sm font-semibold leading-relaxed text-emerald-100/55">
                          Start tracking spending to unlock insights, category charts, and upcoming payment alerts.
                        </p>
                        <button
                          type="button"
                          onClick={openAdd}
                          className="mt-5 inline-flex min-h-[48px] w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 px-6 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25 active:scale-[0.98]"
                        >
                          <Plus size={18} strokeWidth={2.5} /> Add Expense
                        </button>
                      </div>
                    ) : filteredExpenses.length === 0 ? (
                      <div className="rounded-[1.35rem] border border-dashed border-emerald-300/20 bg-emerald-300/8 p-5 text-center">
                        <p className="text-sm font-black text-white">No expenses match register filters</p>
                        <p className="mt-1 text-xs font-semibold text-emerald-100/55">
                          Register filters do not change the dashboard reporting period.
                        </p>
                      </div>
                    ) : (
                      filteredExpenses.map((expense, index) => {
                        const meta = metaMap[expense.id];
                        const status = getExpenseStatus(expense, meta);
                        const isRecurring = Boolean(meta?.repeat && meta.repeat !== "Never");
                        return (
                          <motion.article
                            key={expense.id}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: Math.min(index * 0.025, 0.2), duration: 0.24 }}
                            className="rounded-[1.25rem] border border-white/10 bg-white/[0.06] p-3 shadow-[0_14px_48px_-32px_rgba(0,0,0,0.8)] backdrop-blur-xl sm:p-3.5"
                          >
                            <button type="button" onClick={() => openDetail(expense)} className="w-full min-w-0 text-left">
                              <div className="flex min-w-0 items-start gap-2.5">
                                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-emerald-400 to-lime-300 text-xl shadow-md">
                                  {categoryIcon(expense.category)}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="flex min-w-0 items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <h3 className="truncate text-sm font-black text-white">{expense.title}</h3>
                                      <p className="mt-0.5 truncate text-[11px] font-semibold text-emerald-100/55">
                                        {getFinanceCategoryLabel(expense.category)}
                                        {isRecurring ? " · Recurring" : ""}
                                      </p>
                                    </div>
                                    <div className="shrink-0 text-right">
                                      <p className="text-sm font-black tabular-nums text-lime-100">
                                        {formatNpr(expense.amount)}
                                      </p>
                                      <span
                                        className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.1em] ${STATUS_STYLES[status.tone]}`}
                                      >
                                        {status.label}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] font-bold text-emerald-100/50">
                                    <span>{meta?.paymentMethod ?? DEFAULT_PAYMENT_METHOD}</span>
                                    <span aria-hidden>·</span>
                                    <span>NPR</span>
                                    <span aria-hidden>·</span>
                                    <span>{formatDisplayDate(expense.date)}</span>
                                  </div>
                                </div>
                              </div>
                            </button>
                            <div className="mt-2.5 flex justify-end border-t border-white/8 pt-2.5">
                              <button
                                type="button"
                                onClick={() => openRecordAgain(expense)}
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-lime-300/25 bg-lime-300/10 px-3.5 text-xs font-black text-lime-100 transition active:scale-[0.98]"
                              >
                                <RotateCcw size={13} /> Record Again
                              </button>
                            </div>
                          </motion.article>
                        );
                      })
                    )}
                  </div>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </section>

        <section className="relative overflow-hidden rounded-[1.65rem] border border-lime-300/20 bg-gradient-to-br from-lime-300/16 via-white/[0.055] to-emerald-500/10 p-4 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-lime-300 text-emerald-950">
              <Sparkles size={20} />
            </span>
            <div>
              <h2 className="text-base font-black text-white">Smart Insights</h2>
              <p className="text-xs font-semibold text-emerald-100/55">AI-style signals from your expense data</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {commandInsights.length === 0 ? (
              <p className="text-sm font-semibold text-emerald-100/65">Add expenses to unlock smart insights.</p>
            ) : (
              commandInsights.map((insight) => (
                <div key={insight.id} className={`rounded-2xl border px-3.5 py-3 text-sm font-semibold ${INSIGHT_TONE[insight.tone]}`}>
                  {insight.message}
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4 backdrop-blur-xl">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black uppercase tracking-[0.16em] text-emerald-100/55">
                Monthly Expense Breakdown
              </h2>
              <p className="mt-1 text-xs font-semibold text-emerald-100/45">
                {reportingYear} · paid amount + transaction count · tap a month to open it
              </p>
            </div>
            <CalendarDays size={18} className="text-lime-200" />
          </div>
          <ExpenseMonthlyBreakdownChart
            rows={dashboard.monthlyBreakdown}
            selectedMonthKey={periodMode === "monthly" ? reportingMonthKey : undefined}
            ready={chartsReady && hydrated}
            onSelectMonth={selectMonthFromBreakdown}
          />
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {dashboard.monthlyBreakdown
              .filter((row) => row.paidTransactionCount > 0)
              .slice(0, 4)
              .map((row) => (
                <button
                  key={row.monthKey}
                  type="button"
                  onClick={() => selectMonthFromBreakdown(row.monthKey)}
                  className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left transition active:scale-[0.99]"
                >
                  <p className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-100/45">{row.shortLabel}</p>
                  <p className="mt-1 text-xs font-black text-white">{formatNpr(row.totalPaidNpr)}</p>
                  <p className="mt-0.5 text-[10px] font-semibold text-emerald-100/50">
                    {row.paidTransactionCount} paid
                  </p>
                </button>
              ))}
          </div>
        </section>

        <ExpenseWorkspaceCalendar
          expenses={expenses}
          metaMap={metaMap}
          selectedDate={selectedCalendarDate}
          onSelectDate={setSelectedCalendarDate}
          month={calendarMonth}
          onMonthChange={setCalendarMonth}
        />

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onOpenLegacyHistory}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-4 text-xs font-black text-emerald-50"
          >
            <FileText size={15} /> Reports & History
          </button>
        </div>
      </div>

      <AnimatePresence>
        {notificationsOpen ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] bg-[#020806]/85 backdrop-blur-xl"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              className="relative z-10 mx-auto flex h-full max-w-lg flex-col bg-[#04140f]"
            >
              <header className="flex items-center justify-between border-b border-white/10 px-4 py-4 pt-[calc(1rem+env(safe-area-inset-top,0px))]">
                <div>
                  <h2 className="text-lg font-black text-white">Notifications</h2>
                  <p className="text-xs font-semibold text-emerald-100/55">Profile notification center</p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  className="grid min-h-[44px] min-w-[44px] cursor-pointer place-items-center rounded-full bg-white/[0.06] touch-manipulation"
                  aria-label="Close notifications"
                >
                  <X size={20} />
                </button>
              </header>
              <div className="relative z-10 flex-1 overflow-y-auto px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
                {notifications.length === 0 ? (
                  <p className="py-8 text-center text-sm font-semibold text-emerald-100/55">No notifications yet.</p>
                ) : (
                  <div className="space-y-2">
                    {notifications.map((item) => (
                      <NotificationRow
                        key={item.id}
                        item={item}
                        read={readNotificationIds.includes(item.id)}
                        onOpen={() => {
                          const expense = expenses.find((entry) => entry.id === item.expenseId);
                          markNotificationRead(item.id);
                          setNotificationsOpen(false);
                          // Defer detail open so the center unmounts first (Mobile Safari overlay race).
                          if (expense) {
                            window.setTimeout(() => openDetail(expense), 0);
                          }
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {detailExpense ? (
          <ExpenseDetailSheet
            expense={detailExpense}
            meta={metaMap[detailExpense.id]}
            statusActionPending={statusActionPending}
            onClose={() => setDetailExpense(null)}
            onEdit={() => {
              onEditExpense(detailExpense);
              setDetailExpense(null);
            }}
            onDelete={() => {
              onDeleteExpense(detailExpense);
              setDetailExpense(null);
            }}
            onDuplicate={() => {
              onDuplicateExpense(detailExpense);
              setDetailExpense(null);
            }}
            onRecordAgain={() => {
              openRecordAgain(detailExpense);
            }}
            onMarkPaid={() => {
              void handleMarkPaid(detailExpense);
            }}
            onUnmarkPaid={
              onUnmarkPaid
                ? () => {
                    void handleUnmarkPaid(detailExpense);
                  }
                : undefined
            }
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {addOpen ? (
          <ExpenseAddSheet
            form={form}
            setForm={setForm}
            savePending={savePending}
            onClose={() => {
              if (savePending) return;
              setAddOpen(false);
            }}
            onSave={() => {
              void handleSaveExpense();
            }}
          />
        ) : null}
      </AnimatePresence>
    </main>
  );
}

function NotificationRow({
  item,
  read,
  onOpen,
}: {
  item: ExpenseWorkspaceNotification;
  read: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`relative z-10 flex w-full min-h-[56px] cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 text-left transition touch-manipulation active:scale-[0.99] ${
        read ? "border-white/8 bg-white/[0.03]" : "border-emerald-300/20 bg-emerald-400/10"
      }`}
      aria-label={`${item.message}. Open expense details.`}
    >
      <span className="pointer-events-none text-lg" aria-hidden>
        {NOTIFICATION_DOT[item.tone]}
      </span>
      <div className="min-w-0 flex-1 pointer-events-none">
        <p className="text-sm font-black text-white">{item.message}</p>
        <p className="mt-1 text-xs font-semibold text-emerald-100/55">
          {formatNpr(item.amountNpr)} · Due {formatDisplayDate(item.dueDate)}
        </p>
      </div>
    </button>
  );
}

function ExpenseDetailSheet({
  expense,
  meta,
  statusActionPending,
  onClose,
  onEdit,
  onDelete,
  onDuplicate,
  onRecordAgain,
  onMarkPaid,
  onUnmarkPaid,
}: {
  expense: Expense;
  meta?: ExpenseWorkspaceMeta;
  statusActionPending?: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onRecordAgain: () => void;
  onMarkPaid: () => void;
  onUnmarkPaid?: () => void;
}) {
  const status = getExpenseStatus(expense, meta);
  const dueDate = getDueDate(expense, meta);
  const reminderSummary = formatExpenseRepeatReminder(meta?.repeat, expense.date);
  const repeatLabel =
    meta?.repeat === "Never" || !meta?.repeat
      ? "None"
      : meta.repeat;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[210] bg-[#020806]/85 backdrop-blur-xl">
      <motion.div
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 28 }}
        className="mx-auto flex h-full max-w-lg flex-col overflow-hidden bg-[#04140f]"
      >
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))]">
          <button type="button" onClick={onClose} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-white/[0.06]">
            <X size={20} />
          </button>
          <h2 className="text-lg font-black">Expense Details</h2>
          <button type="button" onClick={onEdit} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-white/[0.06]">
            <Pencil size={18} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-4 py-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          <div className="rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-2xl">{categoryIcon(expense.category)}</p>
                <h3 className="mt-2 text-xl font-black text-white">{expense.title}</h3>
                <p className="mt-1 text-sm font-semibold text-emerald-100/55">{getFinanceCategoryLabel(expense.category)}</p>
              </div>
              <span className={`rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${STATUS_STYLES[status.tone]}`}>
                {status.label}
              </span>
            </div>
            <p className="mt-4 text-3xl font-black text-lime-100">{formatNpr(expense.amount)}</p>
          </div>

          <section className="mt-4 rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Timeline</p>
            <div className="mt-3 space-y-3">
              {[
                ["Expense Date", formatDisplayDate(expense.date)],
                ["Due Date", formatDisplayDate(dueDate)],
                ["Remaining", status.remainingLabel],
                ["Account", meta?.account ?? "Personal"],
                ["Payment Method", meta?.paymentMethod ?? "Bank Transfer"],
                ["Repeat", repeatLabel],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 rounded-xl bg-black/15 px-3 py-2.5">
                  <span className="text-xs font-black uppercase tracking-[0.12em] text-emerald-100/45">{label}</span>
                  <span className="text-sm font-bold text-emerald-50">{value}</span>
                </div>
              ))}
            </div>
          </section>

          {reminderSummary ? (
            <section className="mt-4 rounded-[1.5rem] border border-lime-300/25 bg-gradient-to-br from-emerald-400/14 to-lime-300/10 p-4">
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Repeat / Reminder</p>
              <p className="mt-3 text-sm font-black text-white">🔔 Reminder: {reminderSummary}</p>
            </section>
          ) : null}

          <section className="mt-4 rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Reminder History</p>
            <div className="mt-3 space-y-2">
              {(meta?.reminderHistory ?? []).length === 0 ? (
                <p className="text-sm font-semibold text-emerald-100/55">No reminder events yet.</p>
              ) : (
                meta?.reminderHistory?.map((entry, index) => (
                  <div key={`${entry.date}-${index}`} className="rounded-xl bg-black/15 px-3 py-2 text-sm font-semibold text-emerald-50">
                    {entry.type} · {formatDisplayDate(entry.date)}
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="mt-4 rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Payment History</p>
            <div className="mt-3 space-y-2">
              {meta?.paidAt ? (
                <div className="rounded-xl bg-emerald-500/10 px-3 py-2 text-sm font-semibold text-emerald-50">
                  Paid on {formatDisplayDate(meta.paidAt)} · {formatNpr(expense.amount)}
                </div>
              ) : (
                <p className="text-sm font-semibold text-emerald-100/55">No payment recorded yet.</p>
              )}
            </div>
          </section>

          {expense.receiptImage ? (
            <section className="mt-4 rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4">
              <p className="mb-3 text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Attachment</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={expense.receiptImage} alt="Receipt attachment" className="max-h-56 w-full rounded-2xl object-cover" />
            </section>
          ) : null}

          <section className="mt-4 rounded-[1.5rem] border border-lime-300/20 bg-gradient-to-br from-emerald-400/12 to-lime-300/8 p-4">
            <div className="flex items-center gap-2">
              <Mail size={16} className="text-lime-200" />
              <p className="text-sm font-black text-white">Email Reminder Preview</p>
            </div>
            <div className="mt-3 rounded-2xl border border-white/10 bg-[#03110d] p-4">
              <p className="text-xs font-black uppercase tracking-[0.14em] text-lime-200">Expense Reminder</p>
              <p className="mt-2 text-sm font-bold text-white">{expense.title}</p>
              <p className="mt-1 text-sm font-semibold text-emerald-100/65">{formatNpr(expense.amount)}</p>
              <p className="mt-1 text-sm font-semibold text-emerald-100/65">Due {formatDisplayDate(dueDate)} · {status.remainingLabel}</p>
              <button type="button" className="mt-4 w-full rounded-full bg-gradient-to-r from-emerald-300 to-lime-300 px-4 py-3 text-sm font-black text-emerald-950">
                Open FIRE Nepal
              </button>
            </div>
          </section>

          <div className="mt-4 grid grid-cols-2 gap-2">
            {!meta?.paidAt ? (
              <button
                type="button"
                disabled={statusActionPending}
                onClick={onMarkPaid}
                className="col-span-2 min-h-[52px] rounded-2xl bg-gradient-to-r from-emerald-300 to-lime-300 text-sm font-black text-emerald-950 disabled:opacity-60"
              >
                {statusActionPending ? "Updating…" : "Mark Paid"}
              </button>
            ) : onUnmarkPaid ? (
              <button
                type="button"
                disabled={statusActionPending}
                onClick={onUnmarkPaid}
                className="col-span-2 min-h-[52px] rounded-2xl border border-amber-300/30 bg-amber-500/12 text-sm font-black text-amber-50 disabled:opacity-60"
              >
                {statusActionPending ? "Updating…" : "Revert to Unpaid"}
              </button>
            ) : null}
            <button type="button" onClick={onRecordAgain} className="min-h-[48px] rounded-2xl border border-lime-300/25 bg-lime-300/10 text-sm font-black text-lime-100">
              <RotateCcw size={15} className="mr-1 inline" /> Record Again
            </button>
            <button type="button" onClick={onDuplicate} className="min-h-[48px] rounded-2xl border border-white/10 bg-white/[0.04] text-sm font-black text-emerald-50">
              <Copy size={15} className="mr-1 inline" /> Duplicate
            </button>
            <button type="button" onClick={onDelete} className="col-span-2 min-h-[48px] rounded-2xl border border-red-300/20 bg-red-500/10 text-sm font-black text-red-100">
              <Trash2 size={15} className="mr-1 inline" /> Delete
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function ExpenseAddSheet({
  form,
  setForm,
  savePending,
  onClose,
  onSave,
}: {
  form: WorkspaceForm;
  setForm: Dispatch<SetStateAction<WorkspaceForm>>;
  savePending: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const paymentOptions = PAYMENT_METHOD_OPTIONS.includes(
    form.paymentMethod as (typeof PAYMENT_METHOD_OPTIONS)[number],
  )
    ? PAYMENT_METHOD_OPTIONS
    : ([form.paymentMethod, ...PAYMENT_METHOD_OPTIONS] as string[]);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-[#020806]/85 backdrop-blur-xl">
      <motion.div
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 28 }}
        className="mx-auto flex h-full max-w-lg flex-col overflow-hidden bg-[#04140f]"
      >
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))]">
          <button
            type="button"
            onClick={onClose}
            disabled={savePending}
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-white/[0.06] disabled:opacity-50"
          >
            <X size={20} />
          </button>
          <h2 className="text-lg font-black">Add Expense</h2>
          <button
            type="button"
            onClick={onSave}
            disabled={savePending}
            className="rounded-full bg-gradient-to-r from-emerald-300 to-lime-300 px-4 py-2 text-sm font-black text-emerald-950 disabled:opacity-60"
          >
            {savePending ? "Saving…" : "Save"}
          </button>
        </header>
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          <div className="space-y-5">
            <Field label="Expense Name">
              <input
                value={form.title}
                onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                disabled={savePending}
                className="min-h-[52px] w-full rounded-2xl border border-white/10 bg-black/20 px-4 text-base font-bold text-white outline-none disabled:opacity-60"
                placeholder="Internet Bill"
              />
            </Field>
            <FinanceCategoryPicker
              value={form.category}
              onChange={(category) => setForm((current) => ({ ...current, category }))}
              heading="Category"
            />
            <Field label="Amount (NPR only)">
              <div className="flex min-h-[58px] items-center rounded-2xl border border-emerald-300/20 bg-emerald-300/10 px-4">
                <span className="mr-2 text-lg font-black text-lime-200">NPR</span>
                <input
                  value={form.amount}
                  onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))}
                  inputMode="numeric"
                  disabled={savePending}
                  className="min-w-0 flex-1 bg-transparent text-2xl font-black text-white outline-none disabled:opacity-60"
                  placeholder="1,200"
                />
              </div>
            </Field>
            <Field label="Payment Method">
              <select
                value={form.paymentMethod}
                onChange={(event) => setForm((current) => ({ ...current, paymentMethod: event.target.value }))}
                disabled={savePending}
                className="min-h-[48px] w-full rounded-2xl border border-white/10 bg-black/20 px-3 text-sm font-bold text-white outline-none [color-scheme:dark] disabled:opacity-60"
              >
                {paymentOptions.map((method) => (
                  <option key={method} value={method}>
                    {method}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Expense Date">
              <input
                type="date"
                value={form.expenseDate}
                onChange={(event) => setForm((current) => ({ ...current, expenseDate: event.target.value }))}
                disabled={savePending}
                className="min-h-[48px] w-full max-w-full rounded-2xl border border-white/10 bg-black/20 px-3 text-sm font-bold text-white outline-none [color-scheme:dark] disabled:opacity-60"
              />
            </Field>
            <section className="rounded-[1.5rem] border border-white/10 bg-white/[0.055] p-4">
              <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">Repeat / Reminder (Optional)</p>
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {REPEAT_OPTIONS.map((option) => {
                  const selected = form.repeat === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={savePending}
                      onClick={() => setForm((current) => ({ ...current, repeat: option.id }))}
                      className={`min-h-[44px] rounded-2xl border px-2 text-xs font-black transition active:scale-[0.98] sm:text-sm disabled:opacity-60 ${
                        selected
                          ? "border-lime-300/60 bg-gradient-to-r from-emerald-300/25 to-lime-300/20 text-white shadow-[0_0_24px_rgba(190,242,100,0.12)]"
                          : "border-white/10 bg-white/[0.04] text-emerald-100/70"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              {form.repeat !== "Never" ? (
                <div className="mt-3 rounded-2xl border border-lime-300/25 bg-gradient-to-br from-emerald-400/12 to-lime-300/10 px-3.5 py-3">
                  <p className="text-sm font-black text-white">
                    🔔 Reminder: {formatExpenseRepeatReminder(form.repeat, form.expenseDate) ?? "Scheduled"}
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-xs font-semibold text-emerald-100/50">No reminder.</p>
              )}
            </section>
            <Field label="Notes (Optional)">
              <textarea
                value={form.notes}
                onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
                disabled={savePending}
                className="min-h-[96px] w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm font-semibold text-white outline-none disabled:opacity-60"
                placeholder="Optional notes"
              />
            </Field>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <p className="mb-2 text-[11px] font-black uppercase tracking-[0.16em] text-emerald-100/50">{label}</p>
      {children}
    </section>
  );
}
