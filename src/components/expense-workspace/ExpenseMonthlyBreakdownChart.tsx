"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useFireTheme } from "@/contexts/FireThemeContext";
import { formatNpr } from "@/components/expense-workspace/expense-workspace-utils";
import type { MonthlyBreakdownRow } from "@/lib/expense-workspace/expense-dashboard-analytics";

type ExpenseMonthlyBreakdownChartProps = {
  rows: MonthlyBreakdownRow[];
  selectedMonthKey?: string;
  ready: boolean;
  onSelectMonth: (monthKey: string) => void;
};

export function ExpenseMonthlyBreakdownChart({
  rows,
  selectedMonthKey,
  ready,
  onSelectMonth,
}: ExpenseMonthlyBreakdownChartProps) {
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const chartData = useMemo(
    () =>
      rows.map((row) => ({
        month: row.shortLabel,
        monthKey: row.monthKey,
        spent: row.totalPaidNpr,
        count: row.paidTransactionCount,
      })),
    [rows],
  );

  const tickColor = light ? "#64748b" : "#94a3b8";
  const gridColor = light ? "rgba(15, 23, 42, 0.08)" : "rgba(255,255,255, 0.06)";
  const tooltipBg = light ? "rgba(255,255,255,0.96)" : "rgba(3, 8, 6, 0.94)";
  const tooltipBorder = light ? "rgba(16, 185, 129, 0.25)" : "rgba(52, 211, 153, 0.2)";

  if (!ready) {
    return (
      <div className="flex h-48 items-end gap-1.5 sm:gap-2" aria-hidden>
        {Array.from({ length: 12 }).map((_, index) => (
          <div key={index} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <div className="flex w-full items-end rounded-full bg-white/[0.06]" style={{ height: "100%" }}>
              <div
                className="w-full rounded-full bg-emerald-500/20 motion-safe:animate-pulse"
                style={{ height: `${22 + ((index * 13) % 60)}%`, animationDelay: `${index * 60}ms` }}
              />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const hasData = chartData.some((row) => row.spent > 0);

  if (!hasData) {
    return (
      <div className="flex h-40 items-center justify-center rounded-2xl border border-dashed border-emerald-300/20 bg-emerald-300/5 px-4 text-center">
        <p className="text-sm font-semibold text-emerald-100/55">No paid expenses in this year yet.</p>
      </div>
    );
  }

  return (
    <div className="h-48 sm:h-52">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
          <defs>
            <linearGradient id="expenseMonthlyBreakdown" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#bef264" stopOpacity={0.95} />
              <stop offset="100%" stopColor="#059669" stopOpacity={0.85} />
            </linearGradient>
            <linearGradient id="expenseMonthlyBreakdownActive" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fde047" stopOpacity={0.98} />
              <stop offset="100%" stopColor="#34d399" stopOpacity={0.9} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={gridColor} vertical={false} />
          <XAxis
            dataKey="month"
            stroke={tickColor}
            tick={{ fill: tickColor, fontSize: 10, fontWeight: 700 }}
            tickLine={false}
            axisLine={{ stroke: gridColor }}
            interval={0}
          />
          <YAxis
            stroke={tickColor}
            tick={{ fill: tickColor, fontSize: 10, fontWeight: 700 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(value) => `${Math.round(Number(value) / 1000)}k`}
            width={36}
          />
          <Tooltip
            cursor={{ fill: light ? "rgba(16,185,129,0.08)" : "rgba(52,211,153,0.12)" }}
            contentStyle={{
              background: tooltipBg,
              border: `1px solid ${tooltipBorder}`,
              borderRadius: 14,
              fontSize: 12,
              fontWeight: 700,
              color: light ? "#0f172a" : "#ecfdf5",
            }}
            formatter={(value: number, _name, item) => {
              const count = (item?.payload as { count?: number } | undefined)?.count ?? 0;
              return [`${formatNpr(value)} · ${count} paid`, "Month"];
            }}
          />
          <Bar
            dataKey="spent"
            radius={[8, 8, 0, 0]}
            maxBarSize={28}
            cursor="pointer"
            onClick={(data) => {
              const monthKey = (data as { monthKey?: string } | undefined)?.monthKey;
              if (monthKey) onSelectMonth(monthKey);
            }}
          >
            {chartData.map((entry) => (
              <Cell
                key={entry.monthKey}
                fill={
                  entry.monthKey === selectedMonthKey
                    ? "url(#expenseMonthlyBreakdownActive)"
                    : "url(#expenseMonthlyBreakdown)"
                }
                opacity={entry.spent > 0 ? 1 : 0.35}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
