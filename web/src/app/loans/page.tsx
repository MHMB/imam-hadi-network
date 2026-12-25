"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useMemo } from "react";

import { LoanStatusBadge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { FilterBar, FilterNumber, FilterSearch, FilterSelect } from "@/components/ui/filters";
import { NoteBadge } from "@/components/ui/NoteBadge";
import { PlatformIcon } from "@/components/ui/PlatformIcon";
import { Pagination } from "@/components/ui/Pagination";
import { type SortDir, SortableTh } from "@/components/ui/SortableTh";
import { EmptyState, ErrorState, Loading } from "@/components/ui/States";
import { fmtMoneyMT, toPersianDigits } from "@/lib/format";
import { messages } from "@/lib/i18n";
import { useKpi, useLoans } from "@/lib/query/hooks";
import { useUrlParams } from "@/lib/url-params";

type Status = "all" | "active" | "settled";
type SortKey = "loan_number" | "year" | "total" | "remaining";

const PAGE_SIZE = 25;
const SORT_KEYS: readonly SortKey[] = ["loan_number", "year", "total", "remaining"];
// Newest loans first unless the viewer picks another sort.
const DEFAULT_SORT: SortKey = "loan_number";
const DEFAULT_DIR: SortDir = "desc";

export default function LoansPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LoansInner />
    </Suspense>
  );
}

function LoansInner() {
  const router = useRouter();
  const url = useUrlParams();
  const year = url.num("year");
  const status = (url.str("status") || "all") as Status;
  const q = url.str("q");
  const dueWithin = url.num("due");
  const sortParam = url.str("sort") as SortKey;
  const sortKey: SortKey = SORT_KEYS.includes(sortParam) ? sortParam : DEFAULT_SORT;
  const sortDir: SortDir =
    url.str("dir") === "asc" || url.str("dir") === "desc"
      ? (url.str("dir") as SortDir)
      : sortParam
        ? "asc"
        : DEFAULT_DIR;
  const page = url.num("page") || 1;
  // Any filter change resets to page 1.
  const setFilter = (patch: Record<string, string | number | null>) =>
    url.set({ ...patch, page: null });

  const kpi = useKpi();
  const years = useMemo(
    () => (kpi.data ? [...kpi.data.by_year.map((y) => y.year)].sort((a, b) => b - a) : []),
    [kpi.data],
  );

  const { data, isLoading, isError } = useLoans({
    year: year === "" ? undefined : year,
    status: status === "all" ? undefined : status,
    q: q || undefined,
    due_within_days: dueWithin === "" ? undefined : dueWithin,
    sort: sortKey,
    sort_dir: sortDir,
    page,
    page_size: PAGE_SIZE,
  });

  const onSort = (key: SortKey) => {
    const dir: SortDir =
      key === sortKey
        ? sortDir === "asc"
          ? "desc"
          : "asc"
        : key === "total" || key === "remaining" || key === "loan_number"
          ? "desc"
          : "asc";
    setFilter({ sort: key, dir });
  };

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900 md:text-3xl">{messages.navLoans}</h1>
        <Link
          href="/loans/new"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
        >
          + {messages.newLoan}
        </Link>
      </header>

      {/* Single filter toolbar — search grows, selects sit inline and wrap */}
      <FilterBar>
        <FilterSearch
          value={q}
          onChange={(v) => setFilter({ q: v })}
          placeholder={`${messages.loanNumber}...`}
          ariaLabel={messages.search}
        />
        <FilterSelect
          label={messages.year}
          value={String(year)}
          onChange={(v) => setFilter({ year: v })}
          options={[
            { value: "", label: messages.allYears },
            ...years.map((y) => ({ value: String(y), label: toPersianDigits(y) })),
          ]}
        />
        <FilterSelect
          label={messages.statusLabel}
          value={status}
          onChange={(v) => setFilter({ status: v === "all" ? null : v })}
          options={[
            { value: "all", label: messages.allStatuses },
            { value: "active", label: messages.active },
            { value: "settled", label: messages.settled },
          ]}
        />
        <FilterNumber
          label={messages.dueWithin}
          unit={messages.days}
          value={dueWithin}
          min={0}
          max={3650}
          placeholder="۵"
          onChange={(v) => setFilter({ due: v })}
        />
      </FilterBar>

      {isLoading && <Loading />}
      {isError && <ErrorState />}
      {data && data.items.length === 0 && <EmptyState />}
      {data && data.items.length > 0 && (
        <>
          {/* Mobile cards */}
          <ul className="space-y-2 md:hidden">
            {data.items.map((ln) => (
              <li key={ln.id}>
                <Link
                  href={`/loans/${ln.id}`}
                  className="block rounded-lg border border-slate-200 bg-white p-3 hover:border-slate-300"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                      {messages.loanNumber} {toPersianDigits(ln.loan_number)}
                      {ln.has_note && <NoteBadge flagged={ln.note_flagged} />}
                    </span>
                    <LoanStatusBadge
                      settled={ln.status === "settled"}
                      overdue={ln.overdue ?? false}
                    />
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {toPersianDigits(ln.persian_year)} · {ln.topic_name} · {messages.borrower}:{" "}
                    {ln.borrower_name}
                  </div>
                  <div className="mt-1 text-xs text-slate-700">
                    {fmtMoneyMT(Number(ln.total))} · {messages.remaining}{" "}
                    {fmtMoneyMT(Number(ln.remaining))}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {/* Desktop table */}
          <Card className="table-wrap hidden p-0 md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <SortableTh
                    label={messages.loanNumber}
                    sortKey="loan_number"
                    active={sortKey}
                    dir={sortDir}
                    onSort={onSort}
                  />
                  <SortableTh
                    label={messages.year}
                    sortKey="year"
                    active={sortKey}
                    dir={sortDir}
                    onSort={onSort}
                  />
                  <th className="px-4 py-2 text-start font-medium">{messages.borrower}</th>
                  <th className="px-4 py-2 text-start font-medium">{messages.topic}</th>
                  <SortableTh
                    label={messages.loanTotal}
                    sortKey="total"
                    active={sortKey}
                    dir={sortDir}
                    onSort={onSort}
                  />
                  <SortableTh
                    label={messages.remaining}
                    sortKey="remaining"
                    active={sortKey}
                    dir={sortDir}
                    onSort={onSort}
                  />
                  <th className="px-4 py-2 text-start font-medium">{messages.statusLabel}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((ln) => (
                  <tr
                    key={ln.id}
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest("a")) router.push(`/loans/${ln.id}`);
                    }}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-4 py-3 font-medium">
                      <span className="inline-flex items-center gap-1.5">
                        <Link href={`/loans/${ln.id}`} className="text-slate-900 hover:underline">
                          {toPersianDigits(ln.loan_number)}
                        </Link>
                        {ln.has_note && <NoteBadge flagged={ln.note_flagged} />}
                        {ln.source_platform && (
                          <PlatformIcon platform={ln.source_platform} size={18} />
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3">{toPersianDigits(ln.persian_year)}</td>
                    <td className="px-4 py-3">{ln.borrower_name}</td>
                    <td className="px-4 py-3">{ln.topic_name}</td>
                    <td className="px-4 py-3">{fmtMoneyMT(Number(ln.total))}</td>
                    <td className="px-4 py-3 font-medium">{fmtMoneyMT(Number(ln.remaining))}</td>
                    <td className="px-4 py-3">
                      <LoanStatusBadge
                        settled={ln.status === "settled"}
                        overdue={ln.overdue ?? false}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data.total}
            onChange={(p) => url.set({ page: p === 1 ? null : p })}
          />
        </>
      )}
    </section>
  );
}
