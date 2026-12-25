"use client";

import Link from "next/link";

import { Card } from "@/components/ui/Card";
import { Button, Field, FormError } from "@/components/ui/form";
import { PersonCombobox } from "@/components/ui/PersonCombobox";
import { ErrorState, Loading } from "@/components/ui/States";
import { ApiError, api } from "@/lib/api/client";
import { toPersianDigits } from "@/lib/format";
import { messages } from "@/lib/i18n";
import { useCouncil, useWrite } from "@/lib/query/hooks";

/** «شورای خادمین»: the only people a new loan's main guarantor can be chosen from. */
export default function CouncilPage() {
  const council = useCouncil();
  const set = useWrite((v: { id: number; member: boolean }) => api.setCouncil(v.id, v.member));
  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <Link href="/admin" className="text-sm text-slate-500 hover:text-slate-700">
          ← {messages.navAdmin}
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 md:text-3xl">{messages.councilTitle}</h1>
        <p className="max-w-3xl text-sm text-slate-600">{messages.councilHint}</p>
      </header>
      <Card className="max-w-2xl space-y-4">
        <Field label={messages.councilAdd}>
          {(a) => (
            <PersonCombobox
              id={a.id}
              value={null}
              onChange={(p) => p && set.mutate({ id: p.id, member: true })}
            />
          )}
        </Field>
        <FormError
          message={
            set.error
              ? set.error instanceof ApiError
                ? set.error.message
                : messages.errorGeneric
              : undefined
          }
        />
        {council.isLoading && <Loading />}
        {council.isError && <ErrorState />}
        {council.data && (
          <>
            <h2 className="text-sm font-semibold text-slate-900">
              {messages.councilTitle} ({toPersianDigits(council.data.length)})
            </h2>
            <ul className="divide-y divide-slate-100">
              {council.data.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <Link
                    href={`/persons/${p.id}`}
                    className="inline-flex items-center font-medium text-slate-900 hover:underline"
                  >
                    {p.full_name}
                  </Link>
                  <Button
                    variant="danger"
                    disabled={set.isPending}
                    onClick={() => set.mutate({ id: p.id, member: false })}
                  >
                    {messages.remove}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </section>
  );
}
