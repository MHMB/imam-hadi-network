"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";

import {
  EditLoanDialog,
  EditScheduleDialog,
  PaymentsList,
  loanFields,
} from "@/components/loan/LoanEditDialogs";
import { LoanFlow } from "@/components/loan/LoanFlow";
import { PaymentDialog } from "@/components/loan/PaymentDialog";
import { ReceiptsSection } from "@/components/loan/Receipts";
import { AuditHistory } from "@/components/ui/AuditHistory";
import { Button } from "@/components/ui/form";
import { PlatformIcon } from "@/components/ui/PlatformIcon";
import { LoanStatusBadge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { NoteBadge } from "@/components/ui/NoteBadge";
import { ErrorState, Loading } from "@/components/ui/States";
import { fmtJalaliDate, fmtMoneyMT, toPersianDigits } from "@/lib/format";
import { JALALI_MONTHS, messages } from "@/lib/i18n";
import { isPastDue, todayJalali, type JalaliTriple } from "@/lib/jalali";
import { useLoan } from "@/lib/query/hooks";

type LoanData = NonNullable<ReturnType<typeof useLoan>["data"]>;

type ScheduleRow = {
  key: string;
  lenderId: number;
  lenderName: string;
  year: number;
  month: number;
  day: number;
  amount: number; // still due (or the whole installment once paid)
  paidPart: number; // received so far on a partly paid installment
};

const byDate = (a: ScheduleRow, b: ScheduleRow) =>
  a.year - b.year || a.month - b.month || a.day - b.day;

/** Flatten every lender's installments into one list tagged with the lender,
 * then bucket by status so the admin reads a date-ordered schedule instead of
 * a per-lender grouping. */
function buildSchedule(lenders: LoanData["lenders"], today: JalaliTriple) {
  const overdue: ScheduleRow[] = [];
  const upcoming: ScheduleRow[] = [];
  const paid: ScheduleRow[] = [];
  lenders.forEach((ln) => {
    ln.installments.forEach((inst, i) => {
      const row: ScheduleRow = {
        key: `${ln.party_id}-${i}`,
        lenderId: ln.person.id,
        lenderName: ln.person.full_name,
        year: inst.due_persian_year,
        month: inst.due_persian_month,
        day: inst.due_day_of_month,
        amount: Number(inst.amount) - Number(inst.amount_paid),
        paidPart: Number(inst.amount_paid),
      };
      if (inst.status === "paid") {
        row.amount = Number(inst.amount);
        row.paidPart = 0;
        paid.push(row);
      } else if (isPastDue(row.year, row.month, row.day, today)) {
        overdue.push(row);
      } else {
        upcoming.push(row);
      }
    });
  });
  overdue.sort(byDate);
  upcoming.sort(byDate);
  paid.sort(byDate);
  return { overdue, upcoming, paid };
}

export default function LoanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const loanId = Number(id);
  const { data, isLoading, isError } = useLoan(Number.isFinite(loanId) ? loanId : null);
  const today = useMemo(() => todayJalali(), []);
  const [dialog, setDialog] = useState<"pay" | "edit" | "schedule" | null>(null);
  const flowLenders = useMemo(
    () =>
      (data?.lenders ?? []).map((ln) => ({
        id: ln.person.id,
        name: ln.person.full_name,
        amount: Number(ln.amount),
        installments: ln.installments.map((i) => ({
          y: i.due_persian_year,
          m: i.due_persian_month,
          d: i.due_day_of_month,
          amount: Number(i.amount),
          paid: i.status === "paid",
          paidAmount: Number(i.amount_paid),
        })),
      })),
    [data],
  );

  if (isLoading) return <Loading />;
  if (isError || !data) return <ErrorState />;

  const { loan, topic, guarantor, intermediaries, borrowers, lenders, totals } = data;
  const schedule = buildSchedule(lenders, today);

  const loanNumber = (loan as Record<string, unknown>).loan_number as string;
  const persianYear = (loan as Record<string, unknown>).persian_year as number;
  const channelNumber = (loan as Record<string, unknown>).channel_number as string | null;
  const liaisonLabel = (loan as Record<string, unknown>).liaison_label as string | null;
  const description = (loan as Record<string, unknown>).description as string | null;
  const fields = loanFields(data);

  return (
    <section className="space-y-6">
      <header className="space-y-2">
        <Link href="/loans" className="text-sm text-slate-500 hover:text-slate-700">
          ← {messages.navLoans}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold text-slate-900 md:text-3xl">
            {messages.loanNumber} {toPersianDigits(loanNumber)}
          </h1>
          {fields.source_platform && <PlatformIcon platform={fields.source_platform} size={24} />}
          <div className="ms-auto flex flex-wrap gap-2">
            <Button onClick={() => setDialog("edit")}>{messages.editLoan}</Button>
            <Button onClick={() => setDialog("schedule")}>{messages.editSchedule}</Button>
            {!totals.settled && (
              <Button variant="primary" onClick={() => setDialog("pay")}>
                {messages.recordPayment}
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <LoanStatusBadge settled={totals.settled} overdue={schedule.overdue.length > 0} />
          <span>
            {messages.year}: {toPersianDigits(persianYear)}
          </span>
          <span>·</span>
          <span>{topic.name}</span>
          {channelNumber && (
            <>
              <span>·</span>
              <span>
                {messages.channelNumber}: {toPersianDigits(channelNumber)}
              </span>
            </>
          )}
        </div>
        {/* Who is who on this loan: borrower, guarantor, liaison */}
        <ul aria-label={messages.loanRoles} className="flex flex-wrap gap-2 pt-1">
          {borrowers.map((p) => (
            <li key={p.party_id}>
              <Link
                href={`/persons/${p.person.id}`}
                className="inline-flex min-h-9 items-center gap-2 rounded-full bg-slate-900 px-3 text-sm text-white hover:bg-slate-800"
              >
                <span className="text-slate-400">{messages.borrower}</span>
                <strong className="font-semibold">{p.person.full_name}</strong>
              </Link>
            </li>
          ))}
          {guarantor && (
            <li>
              <Link
                href={`/persons/${guarantor.id}`}
                className="inline-flex min-h-9 items-center gap-2 rounded-full border-[1.5px] border-amber-700 bg-amber-50 px-3 text-sm text-amber-900 hover:bg-amber-100"
              >
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
                <span>{messages.guarantorLoan}</span>
                <strong className="font-semibold">{guarantor.full_name}</strong>
              </Link>
            </li>
          )}
          {intermediaries.map((p) => (
            <li key={p.id} className="inline-flex items-center gap-2">
              <span aria-hidden className="text-slate-400">
                ←
              </span>
              <Link
                href={`/persons/${p.id}`}
                className="inline-flex min-h-9 items-center gap-2 rounded-full border border-amber-300 bg-white px-3 text-sm text-amber-900 hover:bg-amber-50"
              >
                <span>{messages.intermediary}</span>
                <strong className="font-semibold">{p.full_name}</strong>
              </Link>
            </li>
          ))}
          {fields.liaison_person ? (
            <li>
              <Link
                href={`/persons/${fields.liaison_person.id}`}
                className="inline-flex min-h-9 items-center gap-2 rounded-full border border-slate-300 bg-white px-3 text-sm text-slate-700 hover:bg-slate-50"
              >
                <span>{messages.liaison}</span>
                <strong className="font-semibold">{fields.liaison_person.full_name}</strong>
              </Link>
            </li>
          ) : (
            liaisonLabel && (
              <li className="inline-flex min-h-9 items-center gap-2 rounded-full border border-slate-300 bg-white px-3 text-sm text-slate-700">
                <span>{messages.liaison}</span>
                <strong className="font-semibold">{liaisonLabel}</strong>
              </li>
            )
          )}
        </ul>
        {description && (
          <p
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${fields.note_flagged ? "border-red-300 bg-red-50 text-red-950" : "border-amber-300 bg-amber-50 text-amber-950"}`}
          >
            <NoteBadge />
            <span>{description}</span>
          </p>
        )}
      </header>

      {/* Totals strip */}
      <div className="grid grid-cols-3 gap-4">
        <SummaryStat label={messages.loanTotal} value={fmtMoneyMT(Number(totals.total))} />
        <SummaryStat label={messages.paid} value={fmtMoneyMT(Number(totals.paid))} />
        <SummaryStat label={messages.remaining} value={fmtMoneyMT(Number(totals.remaining))} />
      </div>
      {Number(totals.credit) > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {messages.creditHeld}: {fmtMoneyMT(Number(totals.credit))}
        </p>
      )}

      <LoanFlow
        lenders={flowLenders}
        borrowers={borrowers.map((p) => p.person)}
        guarantor={guarantor}
        total={Number(totals.total)}
        today={today}
      />

      {/* Compact lender roster — totals only; the schedule below is by date */}
      {lenders.length > 0 && (
        <Card className="p-0">
          <h2 className="border-b border-slate-100 px-4 py-3 text-lg font-semibold text-slate-900">
            {messages.loanLenders} ({toPersianDigits(lenders.length)})
          </h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {lenders.map((ln) => (
              <li
                key={ln.party_id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2.5"
              >
                <Link
                  href={`/persons/${ln.person.id}`}
                  className="font-medium text-slate-900 hover:underline"
                >
                  {ln.person.full_name}
                </Link>
                <span className="flex flex-wrap gap-x-4 text-xs text-slate-600">
                  <span>
                    {messages.amountLent}: {fmtMoneyMT(Number(ln.amount))}
                  </span>
                  <span className="text-paid">
                    {messages.paid}: {fmtMoneyMT(Number(ln.paid))}
                  </span>
                  <span className={Number(ln.remaining) > 0 ? "text-overdue" : "text-slate-400"}>
                    {messages.remaining}: {fmtMoneyMT(Number(ln.remaining))}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Repayment schedule, by status, each date-ordered */}
      <ScheduleTable title={messages.overdue} tone="overdue" rows={schedule.overdue} />
      <ScheduleTable title={messages.pending} tone="unpaid" rows={schedule.upcoming} />
      <ScheduleTable title={messages.paid} tone="paid" rows={schedule.paid} />

      <PaymentsList loanId={fields.id} />
      <ReceiptsSection loanId={fields.id} />
      <AuditHistory entity="loan" id={fields.id} />

      {dialog === "pay" && <PaymentDialog loan={data} onClose={() => setDialog(null)} />}
      {dialog === "edit" && <EditLoanDialog detail={data} onClose={() => setDialog(null)} />}
      {dialog === "schedule" && (
        <EditScheduleDialog detail={data} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}

const TITLE_TONE: Record<string, string> = {
  overdue: "text-overdue",
  unpaid: "text-slate-900",
  paid: "text-paid",
};

function ScheduleTable({
  title,
  tone,
  rows,
}: {
  title: string;
  tone: "overdue" | "unpaid" | "paid";
  rows: ScheduleRow[];
}) {
  if (rows.length === 0) return null;
  const sum = rows.reduce((acc, r) => acc + r.amount, 0);
  return (
    <Card className="p-0">
      <div className="flex items-baseline justify-between border-b border-slate-100 px-4 py-3">
        <h2 className={`text-base font-semibold ${TITLE_TONE[tone]}`}>
          {title}{" "}
          <span className="text-sm font-normal text-slate-500">
            ({toPersianDigits(rows.length)})
          </span>
        </h2>
        <span className="text-sm text-slate-600">{fmtMoneyMT(sum)}</span>
      </div>
      <div className="table-wrap">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 text-start font-medium">{messages.dueDate}</th>
              <th className="px-4 py-2 text-start font-medium">{messages.repaidTo}</th>
              <th className="px-4 py-2 text-start font-medium">{messages.amount}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.key} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                  {fmtJalaliDate(r.year, r.month, r.day)}
                  <span className="ms-2 text-xs text-slate-400">{JALALI_MONTHS[r.month - 1]}</span>
                </td>
                <td className="px-4 py-2.5">
                  <Link href={`/persons/${r.lenderId}`} className="text-slate-900 hover:underline">
                    {r.lenderName}
                  </Link>
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-900">
                  {fmtMoneyMT(r.amount)}
                  {r.paidPart > 0 && (
                    <span className="ms-2 text-xs font-normal text-paid">
                      + {fmtMoneyMT(r.paidPart)} {messages.paidPart}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-center">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-base font-bold text-slate-900">{value}</p>
    </div>
  );
}
