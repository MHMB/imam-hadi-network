"use client";

import { useRef, useState } from "react";

import { Button, FormError } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api/client";
import { toPersianDigits } from "@/lib/format";
import { messages } from "@/lib/i18n";
import { useReceipts, useWrite } from "@/lib/query/hooks";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

/** Uploads one by one and returns the files that failed: what they belong to is already saved. */
export async function uploadReceipts(
  loanId: number,
  files: File[],
  paymentId?: number,
): Promise<File[]> {
  const failed: File[] = [];
  for (const f of files) {
    try {
      await api.uploadReceipt(loanId, f, paymentId);
    } catch {
      failed.push(f);
    }
  }
  return failed;
}

/** Choose receipts now; the form uploads them after it is saved. */
export function ReceiptPicker({
  files,
  onChange,
  disabled,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [tooBig, setTooBig] = useState<string | null>(null);
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-slate-300 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={disabled} onClick={() => input.current?.click()}>
          + {messages.receiptAdd}
        </Button>
        <span className="text-xs text-slate-600">{messages.receiptsHint}</span>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          aria-label={messages.receiptAdd}
          className="hidden"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            setTooBig(picked.find((f) => f.size > MAX_BYTES)?.name ?? null);
            onChange([...files, ...picked.filter((f) => f.size <= MAX_BYTES)]);
            e.target.value = ""; // the same file can be chosen again
          }}
        />
      </div>
      {tooBig && (
        <p role="alert" className="text-xs text-overdue">
          {messages.receiptTooBig.replace("{name}", tooBig)}
        </p>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {files.map((f, i) => (
            <li
              key={i}
              className="inline-flex max-w-full items-center gap-2 rounded-lg bg-slate-100 ps-3"
            >
              <bdi className="truncate">{f.name}</bdi>
              <button
                type="button"
                disabled={disabled}
                aria-label={`${messages.remove} ${f.name}`}
                className="w-10 text-lg text-slate-500 hover:text-slate-900"
                onClick={() => onChange(files.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Receipts of a loan (its own and its payments'), with upload and remove. */
export function ReceiptsSection({ loanId }: { loanId: number }) {
  const receipts = useReceipts(loanId);
  const add = useWrite(async (files: File[]) => {
    for (const f of files) await api.uploadReceipt(loanId, f);
  });
  const remove = useWrite((id: number) => api.removeReceipt(id));
  const error = add.error ?? remove.error;
  return (
    <section
      aria-labelledby="receipts-h"
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <h2 id="receipts-h" className="text-lg font-semibold text-slate-900">
        {messages.receipts} ({toPersianDigits(receipts.data?.length ?? 0)})
      </h2>
      {receipts.isError && <FormError message={messages.errorGeneric} />}
      {receipts.data && receipts.data.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {receipts.data.map((r, i) => {
            const label = `${r.payment_id ? messages.receiptOfPayment : messages.receiptOf.replace("{n}", "")} ${toPersianDigits(i + 1)}`;
            return (
              <li key={r.id} className="w-32 overflow-hidden rounded-lg border border-slate-200">
                <a
                  href={api.receiptUrl(r.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                  className="flex h-28 items-center justify-center bg-slate-50 text-sm font-semibold text-slate-600 hover:bg-slate-100"
                >
                  {r.content_type.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element -- private file, never cached
                    <img
                      src={api.receiptUrl(r.id)}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    "PDF"
                  )}
                </a>
                <div className="flex items-center justify-between ps-2 text-xs text-slate-700">
                  {label}
                  <button
                    type="button"
                    aria-label={`${messages.remove} ${label}`}
                    disabled={remove.isPending}
                    className="w-10 text-lg text-slate-500 hover:text-overdue"
                    onClick={() => {
                      if (window.confirm(messages.receiptRemoveConfirm)) remove.mutate(r.id);
                    }}
                  >
                    ×
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ReceiptPicker files={[]} disabled={add.isPending} onChange={(f) => add.mutate(f)} />
      {add.isPending && (
        <p role="status" className="text-sm text-slate-600">
          {messages.receiptUploading}
        </p>
      )}
      <FormError
        message={
          error ? (error instanceof ApiError ? error.message : messages.errorGeneric) : undefined
        }
      />
    </section>
  );
}
