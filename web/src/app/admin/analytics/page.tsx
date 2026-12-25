"use client";

import Link from "next/link";
import { type ReactNode, Suspense, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Card, KpiCard } from "@/components/ui/Card";
import { FilterBar, FilterSelect } from "@/components/ui/filters";
import { Button } from "@/components/ui/form";
import { JalaliDatePicker } from "@/components/ui/JalaliDatePicker";
import { Pagination } from "@/components/ui/Pagination";
import { ErrorState, Loading } from "@/components/ui/States";
import type { ReportResponse } from "@/lib/api/client";
import { downloadCsv } from "@/lib/csv";
import { fmtJalaliDate, fmtMoneyMT, fmtNumber, toPersianDigits } from "@/lib/format";
import { JALALI_MONTHS, messages } from "@/lib/i18n";
import { todayJalali } from "@/lib/jalali";
import { useKpi, useReport } from "@/lib/query/hooks";
import { pickOf, rangeOf } from "@/lib/report-range";
import { useUrlParams } from "@/lib/url-params";

type Measure = "loans" | "people" | "amount";
const MEASURES: [Measure, string][] = [
  ["loans", messages.measureLoans],
  ["people", messages.measurePeople],
  ["amount", messages.measureAmount],
];
const SEASONS = ["بهار", "تابستان", "پاییز", "زمستان"];
const PAGE_SIZE = 50;
const INK = "#0f172a";
const TEAL = "#0f766e";
const PAID = "#16a34a";
const UNPAID = "#dc2626";

export default function ReportPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ReportInner />
    </Suspense>
  );
}

function ReportInner() {
  const url = useUrlParams();
  const from = url.str("from");
  const to = url.str("to");
  const measure: Measure = MEASURES.map(([m]) => m).find((m) => m === url.str("by")) ?? "loans";
  const badRange = from !== "" && to !== "" && from > to;
  const { data, isLoading, isError } = useReport(from, to);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-slate-900 md:text-3xl">{messages.adminAnalytics}</h1>
      <RangeBar from={from} to={to} onChange={(r) => url.set({ ...r })} />

      {badRange && (
        <p role="alert" className="text-sm text-overdue">
          {messages.reportBadRange}
        </p>
      )}
      {(!from || !to) && (
        <Card className="py-14 text-center text-sm text-slate-600">{messages.reportStart}</Card>
      )}
      {isLoading && <Loading />}
      {isError && <ErrorState />}
      {data && !badRange && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-slate-600">{messages.reportMeasure}:</span>
            <div
              role="radiogroup"
              aria-label={messages.reportMeasure}
              className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-sm"
            >
              {MEASURES.map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={measure === m}
                  onClick={() => url.set({ by: m === "loans" ? null : m })}
                  className={`rounded-md px-4 text-sm font-medium md:min-h-8 ${measure === m ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <Report data={data} measure={measure} from={from} to={to} />
        </>
      )}
    </section>
  );
}

/** Year → season → month shortcuts beside the two calendars; both drive one range. */
function RangeBar({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (r: { from?: string; to?: string }) => void;
}) {
  const kpi = useKpi();
  const thisYear = todayJalali().jy;
  const years = useMemo(
    () =>
      [...new Set([thisYear, ...(kpi.data?.by_year.map((y) => y.year) ?? [])])].sort(
        (a, b) => b - a,
      ),
    [kpi.data, thisYear],
  );
  const pick = pickOf(from, to);
  const season = pick?.season ?? null;
  const months = JALALI_MONTHS.map((label, i) => ({ value: String(i + 1), label })).filter(
    (_, i) => season === null || Math.floor(i / 3) === season,
  );
  const yearOr = pick?.year ?? thisYear;
  return (
    <FilterBar>
      <FilterSelect
        label={messages.year}
        value={pick ? String(pick.year) : ""}
        onChange={(v) =>
          onChange(
            v
              ? rangeOf({ year: Number(v), season, month: pick?.month ?? null })
              : { from: "", to: "" },
          )
        }
        options={[
          { value: "", label: "—" },
          ...years.map((y) => ({ value: String(y), label: toPersianDigits(y) })),
        ]}
      />
      <FilterSelect
        label={messages.season}
        value={season === null ? "" : String(season)}
        onChange={(v) =>
          onChange(rangeOf({ year: yearOr, season: v ? Number(v) : null, month: null }))
        }
        options={[
          { value: "", label: messages.allItems },
          ...SEASONS.map((label, i) => ({ value: String(i), label })),
        ]}
      />
      <FilterSelect
        label={messages.month}
        value={pick?.month ? String(pick.month) : ""}
        onChange={(v) => onChange(rangeOf({ year: yearOr, season, month: v ? Number(v) : null }))}
        options={[{ value: "", label: messages.allItems }, ...months]}
      />
      <JalaliDatePicker
        label={messages.dateFrom}
        value={from}
        onChange={(v) => onChange({ from: v })}
      />
      <JalaliDatePicker label={messages.dateTo} value={to} onChange={(v) => onChange({ to: v })} />
    </FilterBar>
  );
}

function Report({
  data,
  measure,
  from,
  to,
}: {
  data: ReportResponse;
  measure: Measure;
  from: string;
  to: string;
}) {
  const { totals, due } = data;
  const fmt = measure === "amount" ? fmtMoneyMT : (n: number) => toPersianDigits(n);
  const series =
    measure === "people"
      ? [
          { key: "borrowers", name: messages.reportBorrowers, fill: INK },
          { key: "lenders", name: messages.reportLenders, fill: TEAL },
        ]
      : [
          measure === "loans"
            ? { key: "loans", name: messages.measureLoans, fill: INK }
            : { key: "amount", name: messages.measureAmount, fill: INK },
        ];
  const point = (r: { loans: number; borrowers: number; lenders: number; amount: string }) => ({
    loans: r.loans,
    borrowers: r.borrowers,
    lenders: r.lenders,
    amount: Number(r.amount),
  });
  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label={messages.reportLoans} value={toPersianDigits(totals.loans)} />
        <KpiCard label={messages.reportAmount} value={fmtMoneyMT(Number(totals.amount))} />
        <KpiCard
          label={messages.navPeople}
          value={toPersianDigits(totals.people)}
          hint={`${toPersianDigits(totals.borrowers)} ${messages.reportBorrowers} · ${toPersianDigits(totals.lenders)} ${messages.reportLenders}`}
        />
        <KpiCard
          label={messages.reportDue}
          value={fmtMoneyMT(Number(due.amount_total))}
          hint={`${toPersianDigits(due.count)} ${messages.installment} · ${toPersianDigits(Math.round(due.payment_rate_pct))}٪ ${messages.paymentRate}`}
        />
      </div>
      {totals.approximate > 0 && (
        <p className="text-xs text-slate-600">
          {messages.reportApprox.replace("{n}", toPersianDigits(totals.approximate))}
        </p>
      )}

      <ChartCard title={`${messages.reportByTime} · ${MEASURES.find(([m]) => m === measure)![1]}`}>
        <BarChart data={data.buckets.map((b) => ({ label: b.label_fa, ...point(b) }))}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="label" reversed tick={{ fontSize: 12 }} />
          <YAxis orientation="right" tick={{ fontSize: 12 }} tickFormatter={fmtNumber} />
          <Tooltip formatter={(v, name) => [fmt(Number(v)), String(name)]} />
          {series.length > 1 && <Legend />}
          {series.map((s) => (
            <Bar
              isAnimationActive={false}
              key={s.key}
              dataKey={s.key}
              name={s.name}
              fill={s.fill}
              maxBarSize={48}
            />
          ))}
        </BarChart>
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        {data.topics.length > 0 && (
          <TopicBars topics={data.topics} measure={measure} fmt={fmt} series={series} />
        )}
        {due.count > 0 && (
          <ChartCard title={messages.reportDueChart}>
            <BarChart
              data={data.buckets.map((b) => ({
                label: b.label_fa,
                paid: Number(b.due_paid),
                unpaid: Number(b.due_unpaid),
              }))}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="label" reversed tick={{ fontSize: 12 }} />
              <YAxis orientation="right" tick={{ fontSize: 12 }} tickFormatter={fmtNumber} />
              <Tooltip formatter={(v, name) => [fmtMoneyMT(Number(v)), String(name)]} />
              <Legend />
              <Bar
                isAnimationActive={false}
                dataKey="paid"
                stackId="due"
                name={messages.paid}
                fill={PAID}
                maxBarSize={48}
              />
              <Bar
                isAnimationActive={false}
                dataKey="unpaid"
                stackId="due"
                name={messages.remaining}
                fill={UNPAID}
                maxBarSize={48}
              />
            </BarChart>
          </ChartCard>
        )}
      </div>

      {/* Remount on a new range so the list starts at its first page. */}
      {measure === "people" ? (
        <PeopleList key={`p${from}${to}`} people={data.people} file={`people-${from}_${to}.csv`} />
      ) : (
        <LoansList key={`l${from}${to}`} loans={data.loans} file={`loans-${from}_${to}.csv`} />
      )}
    </>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactElement }) {
  return (
    <Card>
      <h2 className="mb-3 text-base font-semibold text-slate-900">{title}</h2>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

type Topic = ReportResponse["topics"][number];

/** Plain bars instead of a chart: long Persian topic names stay readable. */
function TopicBars({
  topics,
  measure,
  fmt,
  series,
}: {
  topics: Topic[];
  measure: Measure;
  fmt: (n: number) => string;
  series: { key: string; name: string; fill: string }[];
}) {
  const val = (t: Topic, key: string) => Number(t[key as keyof Topic]);
  const weight = (t: Topic) => Math.max(...series.map((s) => val(t, s.key)));
  const sorted = [...topics].sort((a, b) => weight(b) - weight(a));
  const max = Math.max(...sorted.map(weight), 1);
  return (
    <Card>
      <h2 className="mb-3 text-base font-semibold text-slate-900">{messages.reportByTopic}</h2>
      <ul className="max-h-72 space-y-3 overflow-y-auto pe-2 text-sm">
        {sorted.map((t) => (
          <li key={t.topic_name}>
            <div className="flex justify-between gap-3">
              <span className="text-slate-800">{t.topic_name}</span>
              <span className="whitespace-nowrap text-slate-600">
                {measure === "people"
                  ? series.map((s) => `${fmt(val(t, s.key))} ${s.name}`).join(" · ")
                  : fmt(val(t, series[0].key))}
              </span>
            </div>
            {series.map((s) => (
              <div key={s.key} className="mt-1 h-1.5 rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(val(t, s.key) / max) * 100}%`, background: s.fill }}
                />
              </div>
            ))}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ListCard<T>({
  title,
  rows,
  head,
  row,
  onExport,
}: {
  title: string;
  rows: T[];
  head: string[];
  row: (r: T) => ReactNode;
  onExport: () => void;
}) {
  const [page, setPage] = useState(1);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">
          {title} ({toPersianDigits(rows.length)})
        </h2>
        <Button onClick={onExport} disabled={rows.length === 0}>
          {messages.exportCsv}
        </Button>
      </div>
      {rows.length === 0 ? (
        <Card className="text-sm text-slate-500">{messages.empty}</Card>
      ) : (
        <>
          <Card className="table-wrap p-0">
            <table className="min-w-full text-sm">
              <thead className="text-slate-600">
                <tr>
                  {head.map((h) => (
                    <th key={h} className="whitespace-nowrap px-4 py-2 text-start font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(row)}
              </tbody>
            </table>
          </Card>
          <Pagination page={page} pageSize={PAGE_SIZE} total={rows.length} onChange={setPage} />
        </>
      )}
    </section>
  );
}

const names = (people: { full_name: string }[]) => people.map((p) => p.full_name).join("، ");
const isoDate = ([y, m, d]: [number, number, number]) =>
  `${y}/${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}`;

function PersonLinks({ people }: { people: { id: number; full_name: string }[] }) {
  return people.map((p, i) => (
    <span key={p.id}>
      {i > 0 && "، "}
      <Link href={`/persons/${p.id}`} className="text-slate-800 hover:underline">
        {p.full_name}
      </Link>
    </span>
  ));
}

function LoansList({ loans, file }: { loans: ReportResponse["loans"]; file: string }) {
  return (
    <ListCard
      title={messages.navLoans}
      rows={loans}
      head={[
        messages.loanNumber,
        messages.loanDate,
        messages.topic,
        messages.borrower,
        messages.lender,
        messages.amount,
      ]}
      onExport={() =>
        downloadCsv(file, [
          [
            messages.loanNumber,
            messages.channelNumber,
            messages.year,
            messages.loanDate,
            messages.approximate,
            messages.topic,
            messages.borrower,
            messages.lender,
            `${messages.amount} (میلیون تومان)`,
          ],
          ...loans.map((l) => [
            l.loan_number,
            l.channel_number,
            l.persian_year,
            isoDate(l.date),
            l.approximate ? "بله" : "خیر",
            l.topic_name,
            names(l.borrowers),
            names(l.lenders),
            Number(l.total),
          ]),
        ])
      }
      row={(l) => (
        <tr key={l.id} className="hover:bg-slate-50">
          <td className="px-4 py-2.5 font-medium">
            <Link href={`/loans/${l.id}`} className="text-slate-900 hover:underline">
              {toPersianDigits(l.loan_number)}
            </Link>
          </td>
          <td className="whitespace-nowrap px-4 py-2.5">
            {l.approximate && "≈ "}
            {fmtJalaliDate(...l.date)}
          </td>
          <td className="px-4 py-2.5">{l.topic_name}</td>
          <td className="px-4 py-2.5">
            <PersonLinks people={l.borrowers} />
          </td>
          <td className="px-4 py-2.5">
            <PersonLinks people={l.lenders} />
          </td>
          <td className="whitespace-nowrap px-4 py-2.5 font-medium">
            {fmtMoneyMT(Number(l.total))}
          </td>
        </tr>
      )}
    />
  );
}

function PeopleList({ people, file }: { people: ReportResponse["people"]; file: string }) {
  const count = (n: number) => (n ? toPersianDigits(n) : "—");
  const money = (v: string) => (Number(v) ? fmtMoneyMT(Number(v)) : "—");
  return (
    <ListCard
      title={messages.navPeople}
      rows={people}
      head={[
        messages.fullName,
        messages.borrowedLoansCount,
        messages.borrowedAmount,
        messages.lentLoansCount,
        messages.lentAmount,
      ]}
      onExport={() =>
        downloadCsv(file, [
          [
            messages.fullName,
            `${messages.borrowedLoansCount} (تعداد)`,
            `${messages.borrowedAmount} (میلیون تومان)`,
            `${messages.lentLoansCount} (تعداد)`,
            `${messages.lentAmount} (میلیون تومان)`,
          ],
          ...people.map((p) => [
            p.full_name,
            p.borrowed_loans,
            Number(p.borrowed_amount),
            p.lent_loans,
            Number(p.lent_amount),
          ]),
        ])
      }
      row={(p) => (
        <tr key={p.id} className="hover:bg-slate-50">
          <td className="px-4 py-2.5 font-medium">
            <Link href={`/persons/${p.id}`} className="text-slate-900 hover:underline">
              {p.full_name}
            </Link>
          </td>
          <td className="px-4 py-2.5">{count(p.borrowed_loans)}</td>
          <td className="px-4 py-2.5">{money(p.borrowed_amount)}</td>
          <td className="px-4 py-2.5">{count(p.lent_loans)}</td>
          <td className="px-4 py-2.5">{money(p.lent_amount)}</td>
        </tr>
      )}
    />
  );
}
