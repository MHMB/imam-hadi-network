"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { ReceiptPicker, uploadReceipts } from "@/components/loan/Receipts";
import { Button, Dialog, Field, FormError, MoneyInput, TextInput } from "@/components/ui/form";
import { JalaliDatePicker, formatJalaliValue, parseJalali } from "@/components/ui/JalaliDatePicker";
import { ApiError, type LoanDetailResponse, type PaymentPreview, api } from "@/lib/api/client";
import { useClientKey } from "@/lib/client-key";
import { fmtMoneyMT, fmtNumber, toPersianDigits } from "@/lib/format";
import { JALALI_MONTHS, messages } from "@/lib/i18n";
import { todayJalali } from "@/lib/jalali";
import { useWrite } from "@/lib/query/hooks";

type PayMode = "pick" | "schedule" | "manual";

type OpenInst = {
  id: number;
  party: number;
  lender: string;
  y: number;
  m: number;
  d: number;
  remaining: number; // thousandths of a million toman
};

const milli = (v: string | number) => Math.round(Number(v || 0) * 1000);
const fromMilli = (n: number) => (n / 1000).toFixed(3).replace(/\.?0+$/, "");
const dateLabel = (y: number, m: number, d: number) =>
  `${toPersianDigits(d)} ${JALALI_MONTHS[m - 1]} ${toPersianDigits(y)}`;

/** Open installments in schedule order (oldest due, then lender order). */
function openInstallments(loan: LoanDetailResponse): OpenInst[] {
  return loan.lenders
    .flatMap((ln, order) =>
      ln.installments
        .filter((i) => milli(i.amount) > milli(i.amount_paid))
        .map((i) => ({
          id: i.id,
          party: ln.party_id,
          lender: ln.person.full_name,
          y: i.due_persian_year,
          m: i.due_persian_month,
          d: i.due_day_of_month,
          remaining: milli(i.amount) - milli(i.amount_paid),
          order,
        })),
    )
    .sort((a, b) => a.y - b.y || a.m - b.m || a.d - b.d || a.order - b.order);
}

/**
 * Record a payment.  «انتخاب اقساط»: tick whole installments.  «طبق جدول
 * اقساط»: type the amount, the server splits it oldest-due-first (shown
 * before saving); anything left over is the borrower's credit and must be
 * confirmed.  «تقسیم دستی»: per lender, tick or type what each one received.
 */
export function PaymentDialog({
  loan,
  onClose,
}: {
  loan: LoanDetailResponse;
  onClose: () => void;
}) {
  const loanId = Number((loan.loan as Record<string, unknown>).id);
  const clientKey = useClientKey();
  const loanHref = `/loans/${loanId}`;
  const onLoanPage = usePathname() === loanHref;
  const open = useMemo(() => openInstallments(loan), [loan]);
  const t = todayJalali();
  const [mode, setMode] = useState<PayMode>("pick");
  const [amount, setAmount] = useState("");
  const [paid, setPaid] = useState(formatJalaliValue(t.jy, t.jm, t.jd));
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<Set<number>>(() => new Set(open[0] ? [open[0].id] : []));
  const [receipts, setReceipts] = useState<File[]>([]);
  const [manual, setManual] = useState<Record<number, string>>({});
  const [confirmCredit, setConfirmCredit] = useState(false);
  const [preview, setPreview] = useState<PaymentPreview | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  // Ticking installments, or the lenders' shares, decides the amount.
  const pickedSum = open.filter((o) => picked.has(o.id)).reduce((a, o) => a + o.remaining, 0);
  const manualSum = open.reduce((a, o) => a + milli(manual[o.id] ?? "0"), 0);
  const effectiveAmount =
    mode === "pick" ? fromMilli(pickedSum) : mode === "manual" ? fromMilli(manualSum) : amount;

  useEffect(() => {
    setPreview(null);
    setPreviewFailed(false);
    if (mode !== "schedule" || !(Number(amount) > 0)) return;
    let current = true; // ignore a late answer for an amount already changed
    const h = setTimeout(() => {
      api.paymentPreview(loanId, amount).then(
        (p) => current && setPreview(p),
        () => current && setPreviewFailed(true),
      );
    }, 300);
    return () => {
      current = false;
      clearTimeout(h);
    };
  }, [mode, amount, loanId]);

  // A credit confirmation is for one exact amount and split: any change asks again.
  useEffect(() => {
    setConfirmCredit(false);
  }, [mode, amount, picked, manual]);

  const allocations =
    mode === "pick"
      ? open
          .filter((o) => picked.has(o.id))
          .map((o) => ({ installment_id: o.id, amount: fromMilli(o.remaining) }))
      : mode === "manual"
        ? Object.entries(manual)
            .filter(([, v]) => Number(v) > 0)
            .map(([id, v]) => ({ installment_id: Number(id), amount: v }))
        : null;
  const allocatedMilli =
    allocations?.reduce((a, x) => a + milli(x.amount), 0) ??
    (preview ? milli(effectiveAmount) - milli(preview.credit) : 0);
  const creditMilli = milli(effectiveAmount) - allocatedMilli;
  // Until the server's split arrives the credit is unknown — never show a guess.
  const previewing = mode === "schedule" && milli(amount) > 0 && preview === null && !previewFailed;
  // Manual rows asking for more than the installment still owes.
  const overRows = new Set(
    mode === "manual"
      ? open.filter((o) => milli(manual[o.id] ?? "0") > o.remaining).map((o) => o.id)
      : [],
  );

  const save = useWrite(async () => {
    const d = parseJalali(paid)!;
    const payment = {
      amount: effectiveAmount,
      paid: { year: d.jy, month: d.jm, day: d.jd },
      note: note || null,
      allocations,
      confirm_credit: confirmCredit,
    };
    const payments = await api.createPayment(loanId, {
      ...payment,
      client_key: clientKey(payment),
    });
    // The payment is recorded from here on (newest first in the answer): a failed
    // receipt must not look like a failed payment, or it would be entered twice.
    return (await uploadReceipts(loanId, receipts, payments[0].id)).length;
  });
  const failedReceipts = save.data ?? 0;
  const err = save.error instanceof ApiError ? save.error : null;
  const canSave =
    milli(effectiveAmount) > 0 &&
    parseJalali(paid) !== null &&
    !previewing &&
    !previewFailed &&
    overRows.size === 0 &&
    (creditMilli <= 0 || confirmCredit) &&
    creditMilli >= 0 &&
    !save.isPending;

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={`${messages.recordPayment} · ${messages.loanNumber} ${toPersianDigits(String((loan.loan as Record<string, unknown>).loan_number))}`}
      footer={
        <>
          <Button onClick={onClose}>{save.isSuccess ? messages.close : messages.cancel}</Button>
          {!save.isSuccess && (
            <Button
              variant="primary"
              disabled={!canSave}
              onClick={() =>
                save.mutate(undefined, { onSuccess: (failed) => failed === 0 && onClose() })
              }
            >
              {save.isPending ? messages.saving : messages.recordPayment}
            </Button>
          )}
        </>
      }
    >
      {!onLoanPage && (
        <Link
          href={loanHref}
          className="inline-flex h-10 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          {messages.viewLoan}
        </Link>
      )}
      {failedReceipts > 0 ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
        >
          {messages.paymentSavedReceiptsFailed.replace("{n}", toPersianDigits(failedReceipts))}
        </p>
      ) : (
        <>
          <div
            role="radiogroup"
            aria-label={messages.recordPayment}
            className="flex flex-wrap gap-2"
          >
            {(
              [
                ["pick", messages.splitPick],
                ["schedule", messages.splitBySchedule],
                ["manual", messages.splitManual],
              ] as [PayMode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`h-9 rounded-full border px-4 text-sm font-medium ${mode === m ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-800"}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {mode !== "schedule" ? (
              <div className="space-y-1">
                <span className="block text-sm font-medium text-slate-700">
                  {messages.paymentAmount}
                </span>
                <p className="flex h-10 items-center rounded-lg bg-slate-50 px-3 text-sm font-semibold">
                  {fmtMoneyMT(Number(effectiveAmount))}
                </p>
              </div>
            ) : (
              <Field label={messages.paymentAmount} required error={err?.fields.amount}>
                {(a) => <MoneyInput {...a} value={amount} onChange={setAmount} />}
              </Field>
            )}
            <div className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">
                {messages.paymentDate}
              </span>
              <JalaliDatePicker label={messages.paymentDate} value={paid} onChange={setPaid} />
            </div>
          </div>

          <section
            aria-label={messages.openInstallments}
            className="rounded-xl border border-slate-200"
          >
            <h3 className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
              {messages.openInstallments}
            </h3>
            {mode === "manual" && (
              <ManualSplit
                open={open}
                manual={manual}
                overRows={overRows}
                onChange={(patch) => setManual((s) => ({ ...s, ...patch }))}
              />
            )}
            <ul
              hidden={mode === "manual"}
              className="max-h-72 divide-y divide-slate-100 overflow-y-auto"
            >
              {open.map((o) => {
                const scheduled = preview?.allocations.find((a) => a.installment_id === o.id);
                return (
                  <li key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                    {mode === "pick" && (
                      <input
                        type="checkbox"
                        aria-label={`${o.lender} ${dateLabel(o.y, o.m, o.d)}`}
                        checked={picked.has(o.id)}
                        onChange={(e) =>
                          setPicked((s) => {
                            const n = new Set(s);
                            if (e.target.checked) n.add(o.id);
                            else n.delete(o.id);
                            return n;
                          })
                        }
                      />
                    )}
                    <span className="w-36 text-slate-700">{dateLabel(o.y, o.m, o.d)}</span>
                    <span className="min-w-28 flex-1 text-slate-900">{o.lender}</span>
                    <span className="text-xs text-slate-500">
                      {messages.remaining}: {fmtMoneyMT(o.remaining / 1000)}
                    </span>
                    {mode === "schedule" && previewing && (
                      <span
                        aria-hidden
                        className="h-5 w-24 animate-pulse rounded-full bg-slate-200 motion-reduce:animate-none"
                      />
                    )}
                    {mode === "schedule" && scheduled && (
                      <span className="rounded-full bg-paid/10 px-2 py-0.5 text-xs font-semibold text-paid">
                        + {fmtMoneyMT(Number(scheduled.amount))}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {previewing && (
            <p role="status" aria-live="polite" className="text-sm text-slate-600">
              {messages.splitCalculating}
            </p>
          )}
          {previewFailed && (
            <p role="alert" className="text-sm text-overdue">
              {messages.previewFailed}
            </p>
          )}
          {!previewing && !previewFailed && creditMilli > 0 && (
            <div
              className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
              role="alert"
            >
              <p>{messages.creditWarning.replace("{amount}", fmtNumber(creditMilli / 1000))}</p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={confirmCredit}
                  onChange={(e) => setConfirmCredit(e.target.checked)}
                  className="mt-1"
                />
                {messages.creditConfirm}
              </label>
            </div>
          )}
          {!previewing && creditMilli < 0 && (
            <p className="text-sm text-overdue" role="alert">
              {err?.fields.allocations ?? messages.rowMismatch}
            </p>
          )}

          <Field label={messages.paymentNote}>
            {(a) => <TextInput {...a} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-slate-700">{messages.receipts}</h3>
            <ReceiptPicker files={receipts} onChange={setReceipts} disabled={save.isPending} />
          </div>
          <FormError
            message={
              err && !err.fields.amount ? (err.fields.allocations ?? err.message) : undefined
            }
          />
        </>
      )}
    </Dialog>
  );
}

/** Per lender: tick a due installment (or all of them) as settled, or type a part. */
function ManualSplit({
  open,
  manual,
  overRows,
  onChange,
}: {
  open: OpenInst[];
  manual: Record<number, string>;
  overRows: Set<number>;
  onChange: (patch: Record<number, string>) => void;
}) {
  const t = todayJalali();
  const isDue = (o: OpenInst) => o.y * 10000 + o.m * 100 + o.d <= t.jy * 10000 + t.jm * 100 + t.jd;
  const full = (o: OpenInst) => milli(manual[o.id] ?? "0") === o.remaining;
  const settle = (rows: OpenInst[], on: boolean) =>
    onChange(Object.fromEntries(rows.map((o) => [o.id, on ? fromMilli(o.remaining) : ""])));
  const lenders = [...new Set(open.map((o) => o.party))].map((party) =>
    open.filter((o) => o.party === party),
  );
  return (
    <div className="max-h-96 divide-y divide-slate-200 overflow-y-auto">
      {lenders.map((rows) => {
        const due = rows.filter(isDue);
        const dueSum = due.reduce((a, o) => a + o.remaining, 0);
        return (
          <section key={rows[0].party} className="px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-slate-900">{rows[0].lender}</h4>
              {due.length > 0 ? (
                <label className="inline-flex min-h-9 items-center gap-2 text-slate-800">
                  <input
                    type="checkbox"
                    checked={due.every(full)}
                    onChange={(e) => settle(due, e.target.checked)}
                  />
                  {messages.settleDueOf.replace("{amount}", fmtMoneyMT(dueSum / 1000))}
                </label>
              ) : (
                <span className="text-xs text-slate-500">{messages.noDueYet}</span>
              )}
            </div>
            <ul>
              {rows.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 py-1">
                  <label className="flex min-w-44 flex-1 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={full(o)}
                      onChange={(e) => settle([o], e.target.checked)}
                    />
                    <span className={isDue(o) ? "text-overdue" : "text-slate-700"}>
                      {dateLabel(o.y, o.m, o.d)}
                    </span>
                  </label>
                  <span className="text-xs text-slate-500">
                    {messages.remaining}: {fmtMoneyMT(o.remaining / 1000)}
                  </span>
                  <div className="w-36">
                    <MoneyInput
                      aria-label={`${messages.allocation} ${o.lender} ${dateLabel(o.y, o.m, o.d)}`}
                      aria-invalid={overRows.has(o.id) || undefined}
                      aria-describedby={overRows.has(o.id) ? `over-${o.id}` : undefined}
                      value={manual[o.id] ?? ""}
                      onChange={(v) => onChange({ [o.id]: v })}
                    />
                    {overRows.has(o.id) && (
                      <p id={`over-${o.id}`} className="mt-1 text-xs text-overdue">
                        {messages.overRemaining.replace("{amount}", fmtNumber(o.remaining / 1000))}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
