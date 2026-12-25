"use client";

import { Button, MoneyInput, Select } from "@/components/ui/form";
import { JalaliDatePicker, formatJalaliValue, parseJalali } from "@/components/ui/JalaliDatePicker";
import { fmtMoneyMT, fmtNumber, toPersianDigits } from "@/lib/format";
import { messages } from "@/lib/i18n";
import {
  type GridGroup,
  type GridLender,
  addRow,
  groupByDate,
  lenderDiff,
  moveRow,
  nextMonth,
  patchRows,
  removeRows,
  sumMilli,
} from "@/lib/schedule-grid";

/**
 * One block per installment (due date) with everyone who is repaid in it.
 * Date, people and amounts are editable; the footer checks live that each
 * lender gets back exactly what they lent.
 */
export function ScheduleGrid({
  lenders,
  onChange,
  errors = {},
}: {
  lenders: GridLender[];
  onChange: (next: GridLender[]) => void;
  errors?: Record<string, string>;
}) {
  const groups = groupByDate(lenders);
  const last = groups[groups.length - 1];
  const inst = (r: { li: number; ii: number }) => lenders[r.li].installments[r.ii];
  const grand = sumMilli(lenders.flatMap((l) => l.installments.map((i) => i.amount)));
  const wanted = sumMilli(lenders.map((l) => l.amount));
  const missing = lenders.some((l) => l.installments.some((i) => !(Number(i.amount) > 0)));

  const addPerson = (g: GridGroup) => {
    const here = new Set(g.rows.map((r) => r.li));
    const li = lenders.findIndex((_, j) => !here.has(j));
    const { year, month, day } = g;
    onChange(addRow(lenders, li < 0 ? 0 : li, { year, month, day, amount: "" }));
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">{messages.scheduleEditHint}</p>
      <ol className="space-y-3">
        {groups.map((g, gi) => {
          const locked = g.rows.some((r) => inst(r).locked || Number(inst(r).paid ?? 0) > 0);
          return (
            <li
              key={`${g.year}-${g.month}-${g.day}`}
              className="rounded-xl border border-slate-200"
            >
              <header className="flex flex-wrap items-center gap-3 rounded-t-xl border-b border-slate-100 bg-slate-50 px-3 py-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {messages.installmentNo.replace("{n}", toPersianDigits(gi + 1))}
                </h3>
                <JalaliDatePicker
                  label={messages.dueDate}
                  clearable={false}
                  value={formatJalaliValue(g.year, g.month, g.day)}
                  onChange={(v) => {
                    const d = parseJalali(v);
                    if (d)
                      onChange(patchRows(lenders, g.rows, { year: d.jy, month: d.jm, day: d.jd }));
                  }}
                />
                <span className="ms-auto text-sm font-medium text-slate-700">
                  {fmtMoneyMT(sumMilli(g.rows.map((r) => inst(r).amount)) / 1000)}
                </span>
                {!locked && (
                  <Button
                    aria-label={messages.removeInstallment}
                    title={messages.removeInstallment}
                    className="w-10 px-0"
                    onClick={() => onChange(removeRows(lenders, g.rows))}
                  >
                    ×
                  </Button>
                )}
              </header>
              <ul className="divide-y divide-slate-100">
                {g.rows.map((r) => {
                  const i = inst(r);
                  const paid = Number(i.paid ?? 0);
                  const fixed = i.locked || paid > 0;
                  return (
                    <li
                      key={`${r.li}-${r.ii}`}
                      className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
                    >
                      <div className="min-w-40 flex-1">
                        {fixed || lenders.length === 1 ? (
                          <span className="font-medium text-slate-900">{lenders[r.li].name}</span>
                        ) : (
                          <Select
                            aria-label={messages.lender}
                            value={r.li}
                            onChange={(e) => onChange(moveRow(lenders, r, Number(e.target.value)))}
                          >
                            {lenders.map((l, j) => (
                              <option key={l.key} value={j}>
                                {l.name}
                              </option>
                            ))}
                          </Select>
                        )}
                      </div>
                      <div className="w-40">
                        <MoneyInput
                          aria-label={`${messages.amount} ${lenders[r.li].name}`}
                          aria-invalid={!(Number(i.amount) > 0) || undefined}
                          value={i.amount}
                          onChange={(v) => onChange(patchRows(lenders, [r], { amount: v }))}
                        />
                      </div>
                      {paid > 0 ? (
                        <span className="text-xs text-paid">
                          {messages.paidPart}: {fmtMoneyMT(paid)}
                        </span>
                      ) : i.locked ? (
                        <span className="text-xs text-slate-500">{messages.hasPaymentHistory}</span>
                      ) : (
                        <Button
                          aria-label={`${messages.remove} ${lenders[r.li].name}`}
                          className="w-10 px-0"
                          onClick={() => onChange(removeRows(lenders, [r]))}
                        >
                          ×
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {g.rows.length < lenders.length && (
                <div className="border-t border-slate-100 px-3 py-2">
                  <Button onClick={() => addPerson(g)}>+ {messages.addPersonToInstallment}</Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Button
        disabled={!last}
        onClick={() => {
          const row = { ...nextMonth(last), amount: "" };
          onChange(lenders.map((l) => ({ ...l, installments: [...l.installments, row] })));
        }}
      >
        + {messages.addInstallment}
      </Button>

      <section
        aria-label={messages.gridTotals}
        aria-live="polite"
        className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm"
      >
        <h3 className="font-semibold text-slate-900">{messages.gridTotals}</h3>
        <ul className="space-y-1">
          {lenders.map((l, li) => {
            const sum = sumMilli(l.installments.map((i) => i.amount)) / 1000;
            return (
              <li key={l.key}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-slate-800">{l.name}</span>
                  <Check
                    ok={lenderDiff(l) === 0}
                    text={messages.gridTotalOf
                      .replace("{sum}", fmtNumber(sum))
                      .replace("{total}", fmtMoneyMT(Number(l.amount || 0)))}
                  />
                </div>
                {errors[`lenders.${li}`] && (
                  <p role="alert" className="text-xs text-overdue">
                    {errors[`lenders.${li}`]}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-200 pt-2 font-semibold">
          <span>{messages.loanTotal}</span>
          <Check
            ok={grand === wanted}
            text={messages.gridTotalOf
              .replace("{sum}", fmtNumber(grand / 1000))
              .replace("{total}", fmtMoneyMT(wanted / 1000))}
          />
        </div>
        {missing && <p className="text-xs text-overdue">{messages.gridAmountMissing}</p>}
      </section>
    </div>
  );
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className="text-slate-700">
      {text}{" "}
      <span className={`font-semibold ${ok ? "text-paid" : "text-overdue"}`}>
        {ok ? `✓ ${messages.rowOk}` : messages.rowMismatch}
      </span>
    </span>
  );
}
