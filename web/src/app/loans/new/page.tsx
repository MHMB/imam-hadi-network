"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  type ChainRow,
  IntermediariesField,
  MainGuarantorField,
  chainIds,
} from "@/components/loan/GuaranteeFields";
import { MissingList } from "@/components/loan/MissingList";
import { ReceiptPicker, uploadReceipts } from "@/components/loan/Receipts";
import { ScheduleGrid } from "@/components/loan/ScheduleGrid";
import { TopicSelect } from "@/components/loan/TopicSelect";
import { PersonPicker } from "@/components/person/PersonPicker";
import { Card } from "@/components/ui/Card";
import {
  Button,
  Field,
  FormError,
  MoneyInput,
  Select,
  TextInput,
  Textarea,
  normalizeNumber,
} from "@/components/ui/form";
import { JalaliDatePicker, formatJalaliValue, parseJalali } from "@/components/ui/JalaliDatePicker";
import type { PickedPerson } from "@/components/ui/PersonCombobox";
import { PLATFORMS, platformLabel } from "@/components/ui/PlatformIcon";
import { ApiError, type Platform, api } from "@/lib/api/client";
import { useClientKey } from "@/lib/client-key";
import { fmtMoneyMT, toPersianDigits } from "@/lib/format";
import { messages } from "@/lib/i18n";
import { todayJalali } from "@/lib/jalali";
import { useWrite } from "@/lib/query/hooks";
import { type GridLender, gridOk, sumMilli } from "@/lib/schedule-grid";

type LenderRow = { key: number; person: PickedPerson | null; amount: string };
type Mode = "equal" | "alternate";

export default function NewLoanPage() {
  const router = useRouter();
  const clientKey = useClientKey();
  const today = todayJalali();
  const nextMonth = today.jm === 12 ? { y: today.jy + 1, m: 1 } : { y: today.jy, m: today.jm + 1 };

  const [borrower, setBorrower] = useState<PickedPerson | null>(null);
  const [topicId, setTopicId] = useState("");
  const [lenders, setLenders] = useState<LenderRow[]>([{ key: 1, person: null, amount: "" }]);
  const [months, setMonths] = useState("10");
  const [firstDue, setFirstDue] = useState(formatJalaliValue(nextMonth.y, nextMonth.m, 1));
  const [issued, setIssued] = useState(formatJalaliValue(today.jy, today.jm, today.jd));
  const [mode, setMode] = useState<Mode>("equal");
  const [schedule, setSchedule] = useState<GridLender[] | null>(null);
  const [guarantor, setGuarantor] = useState<PickedPerson | null>(null);
  const [chain, setChain] = useState<ChainRow[]>([]);
  const [channelNumber, setChannelNumber] = useState("");
  const [receipts, setReceipts] = useState<File[]>([]);
  const [platform, setPlatform] = useState<Platform | "">("");
  const [note, setNote] = useState("");
  const [flagged, setFlagged] = useState(false);

  const total = sumMilli(lenders.map((l) => l.amount)) / 1000;

  const preview = useWrite(() => {
    const fd = parseJalali(firstDue);
    return api.schedulePreview({
      lenders: lenders.map((l) => ({ person_id: l.person!.id, amount: l.amount })),
      months: Number(months),
      first_due: { year: fd!.jy, month: fd!.jm, day: fd!.jd },
      mode,
    });
  });
  const create = useWrite(async () => {
    const iss = parseJalali(issued);
    const loan = {
      borrower_id: borrower!.id,
      topic_id: Number(topicId),
      lenders: (schedule ?? []).map((g) => ({
        person_id: Number(g.key),
        amount: g.amount,
        installments: g.installments.map((i) => ({
          year: i.year,
          month: i.month,
          day: i.day,
          amount: i.amount,
        })),
      })),
      issued: iss ? { year: iss.jy, month: iss.jm, day: iss.jd } : null,
      guarantor_id: guarantor?.id ?? null,
      channel_number: channelNumber || null,
      intermediary_ids: chainIds(chain),
      source_platform: platform || null,
      description: note || null,
      note_flagged: flagged,
    };
    const { id } = await api.createLoan({ ...loan, client_key: clientKey(loan) });
    // The loan exists from here on: a failed receipt must not look like a failed loan.
    return { id, failed: (await uploadReceipts(id, receipts)).length };
  });
  const previewErr = preview.error instanceof ApiError ? preview.error : null;
  const err = create.error instanceof ApiError ? create.error : null;

  const buildSchedule = () =>
    preview.mutate(undefined, {
      onSuccess: (p) =>
        setSchedule(
          p.lenders.map((ln) => ({
            key: String(ln.person_id),
            name: lenders.find((l) => l.person?.id === ln.person_id)?.person?.full_name ?? "",
            amount: String(ln.amount),
            installments: ln.installments.map((i) => ({ ...i, amount: String(Number(i.amount)) })),
          })),
        ),
    });

  // The table belongs to these inputs: changing any of them asks for a new one.
  const andReset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setSchedule(null);
      preview.reset();
    };
  const setLendersAndReset = andReset(setLenders);
  const words = (xs: (string | false)[]) => xs.filter((x): x is string => x !== false);
  const missingForSchedule = words([
    lenders.some((l) => !l.person) && messages.missingLender,
    lenders.some((l) => !(Number(l.amount) > 0)) && messages.missingLenderAmount,
    !(Number(months) > 0) && messages.missingMonths,
    !firstDue && messages.missingFirstDue,
  ]);
  const missing = words([
    !borrower && messages.missingBorrower,
    !topicId && messages.missingTopic,
    ...missingForSchedule,
    missingForSchedule.length === 0 && schedule === null && messages.missingSchedule,
    schedule !== null && !gridOk(schedule) && messages.missingGrid,
    chain.some((r) => !r.person) && messages.missingIntermediary,
  ]);

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <Link href="/loans" className="text-sm text-slate-500 hover:text-slate-700">
          ← {messages.navLoans}
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 md:text-3xl">{messages.newLoan}</h1>
      </header>

      <Card className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr]">
          <Field label={messages.borrower} required error={err?.fields.borrower_id}>
            {(a) => (
              <PersonPicker
                id={a.id}
                describedBy={a["aria-describedby"]}
                invalid={a["aria-invalid"]}
                value={borrower}
                onChange={setBorrower}
              />
            )}
          </Field>
          <TopicSelect value={topicId} onChange={setTopicId} error={err?.fields.topic_id} />
          <Field label={messages.channelNumber} error={err?.fields.channel_number}>
            {(a) => (
              <TextInput
                {...a}
                inputMode="numeric"
                maxLength={32}
                value={channelNumber}
                onChange={(e) => setChannelNumber(e.target.value)}
              />
            )}
          </Field>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">
            {messages.loanLenders} <span className="text-overdue">*</span>
          </legend>
          {lenders.map((l, i) => (
            <div key={l.key} className="flex flex-wrap items-start gap-2">
              <div className="min-w-56 flex-1">
                <PersonPicker
                  value={l.person}
                  onChange={(p) =>
                    setLendersAndReset(lenders.map((x, j) => (j === i ? { ...x, person: p } : x)))
                  }
                  invalid={Boolean(err?.fields[`lenders.${i}`])}
                />
              </div>
              <div className="w-44">
                <MoneyInput
                  aria-label={messages.amount}
                  value={l.amount}
                  onChange={(v) =>
                    setLendersAndReset(lenders.map((x, j) => (j === i ? { ...x, amount: v } : x)))
                  }
                />
              </div>
              {lenders.length > 1 && (
                <Button
                  aria-label={messages.remove}
                  className="w-10 px-0"
                  onClick={() => setLendersAndReset(lenders.filter((_, j) => j !== i))}
                >
                  ×
                </Button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              onClick={() =>
                setLendersAndReset([...lenders, { key: Date.now(), person: null, amount: "" }])
              }
            >
              + {messages.addLender}
            </Button>
            <span className="text-sm font-semibold text-slate-900">
              {messages.loanTotal}: {fmtMoneyMT(total)}
            </span>
          </div>
        </fieldset>
      </Card>

      <Card className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">{messages.scheduleTitle}</h2>
        <div
          role="radiogroup"
          aria-label={messages.scheduleMode}
          className="grid gap-2 md:grid-cols-2"
        >
          {(["equal", "alternate"] as Mode[]).map((m) => (
            <label
              key={m}
              className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${mode === m ? "border-slate-900 bg-slate-50" : "border-slate-200"}`}
            >
              <input
                type="radio"
                name="mode"
                checked={mode === m}
                onChange={() => andReset(setMode)(m)}
              />
              <span>
                <span className="block text-sm font-semibold text-slate-900">
                  {m === "equal" ? messages.modeEqual : messages.modeAlternate}
                </span>
                <span className="block text-xs text-slate-600">
                  {m === "equal" ? messages.modeEqualHint : messages.modeAlternateHint}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={messages.months} error={previewErr?.fields.months}>
            {(a) => (
              <TextInput
                {...a}
                inputMode="numeric"
                dir="ltr"
                value={months}
                onChange={(e) =>
                  andReset(setMonths)(normalizeNumber(e.target.value).replace(".", "").slice(0, 2))
                }
                className="w-24 text-start"
              />
            )}
          </Field>
          <div className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">{messages.firstDue}</span>
            <JalaliDatePicker
              label={messages.firstDue}
              value={firstDue}
              onChange={andReset(setFirstDue)}
            />
          </div>
          <Button
            variant="primary"
            disabled={missingForSchedule.length > 0 || preview.isPending}
            onClick={buildSchedule}
          >
            {messages.buildSchedule}
          </Button>
        </div>
        {schedule === null && (
          <MissingList title={messages.beforeSchedule} items={missingForSchedule} />
        )}
        <FormError
          message={previewErr && !previewErr.fields.months ? previewErr.message : undefined}
        />
        {schedule && (
          <ScheduleGrid lenders={schedule} onChange={setSchedule} errors={err?.fields} />
        )}
      </Card>

      <Card className="space-y-4">
        <MainGuarantorField
          value={guarantor}
          onChange={setGuarantor}
          error={err?.fields.guarantor_id}
        />
        <IntermediariesField rows={chain} onChange={setChain} errors={err?.fields} />
      </Card>

      <Card className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={messages.platform}>
            {(a) => (
              <Select
                {...a}
                value={platform}
                onChange={(e) => setPlatform(e.target.value as Platform)}
              >
                <option value="">—</option>
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {platformLabel(p)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">{messages.issuedDate}</span>
            <JalaliDatePicker label={messages.issuedDate} value={issued} onChange={setIssued} />
          </div>
        </div>
        <Field label={messages.paymentNote} error={err?.fields.description}>
          {(a) => <Textarea {...a} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <label className="inline-flex items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
          {messages.noteImportant}
        </label>
        <div className="space-y-1">
          <h2 className="text-sm font-medium text-slate-700">{messages.receipts}</h2>
          <ReceiptPicker files={receipts} onChange={setReceipts} disabled={create.isPending} />
        </div>
      </Card>

      <FormError
        message={
          err && !Object.keys(err.fields).some((k) => /^(lenders|intermediary_ids)|_id$/.test(k))
            ? err.message
            : undefined
        }
      />
      {create.data && create.data.failed > 0 && (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <p>
            {messages.loanSavedReceiptsFailed.replace("{n}", toPersianDigits(create.data.failed))}
          </p>
          <Link href={`/loans/${create.data.id}`} className="font-semibold underline">
            {messages.openLoan}
          </Link>
        </div>
      )}
      <MissingList title={messages.beforeSaving} items={missing} />
      <div className="flex justify-end gap-2">
        <Link
          href="/loans"
          className="inline-flex h-10 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50"
        >
          {messages.cancel}
        </Link>
        <Button
          variant="primary"
          disabled={missing.length > 0 || create.isPending || create.isSuccess}
          onClick={() =>
            create.mutate(undefined, {
              onSuccess: (r) => {
                if (r.failed === 0) router.push(`/loans/${r.id}`);
              },
            })
          }
        >
          {create.isPending || create.isSuccess ? messages.saving : messages.createLoan}
        </Button>
      </div>
    </section>
  );
}
