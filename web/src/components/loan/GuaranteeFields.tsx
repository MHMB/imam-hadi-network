"use client";

import { PersonPicker } from "@/components/person/PersonPicker";
import { Button, Field, Select } from "@/components/ui/form";
import type { PickedPerson } from "@/components/ui/PersonCombobox";
import { messages } from "@/lib/i18n";
import { useCouncil } from "@/lib/query/hooks";

/**
 * «ضامن اصلی قرض»: chosen from «شورای خادمین».  While that list is empty any
 * person can be picked; a loan's current guarantor always stays selectable.
 */
export function MainGuarantorField({
  value,
  onChange,
  current,
  error,
}: {
  value: PickedPerson | null;
  onChange: (p: PickedPerson | null) => void;
  current?: PickedPerson | null;
  error?: string;
}) {
  const council = useCouncil();
  const members: PickedPerson[] = council.data ?? [];
  const options =
    current && !members.some((m) => m.id === current.id) ? [current, ...members] : members;
  const free = council.isSuccess && members.length === 0;
  return (
    <Field
      label={messages.guarantorLoan}
      error={error ?? (council.isError ? messages.errorGeneric : undefined)}
      hint={free ? messages.councilEmptyHint : undefined}
    >
      {(a) =>
        free ? (
          <PersonPicker
            id={a.id}
            describedBy={a["aria-describedby"]}
            invalid={a["aria-invalid"]}
            value={value}
            onChange={onChange}
          />
        ) : (
          <Select
            {...a}
            disabled={!council.isSuccess}
            value={value?.id ?? ""}
            onChange={(e) => onChange(options.find((o) => o.id === Number(e.target.value)) ?? null)}
          >
            <option value="">—</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.full_name}
              </option>
            ))}
          </Select>
        )
      }
    </Field>
  );
}

export type ChainRow = { key: number; person: PickedPerson | null };
export const toChain = (people: PickedPerson[]): ChainRow[] =>
  people.map((person) => ({ key: person.id, person }));
export const chainIds = (rows: ChainRow[]) => rows.flatMap((r) => (r.person ? [r.person.id] : []));

/** «ضامن واسط»: ordered, from the council's side down to the borrower's side. */
export function IntermediariesField({
  rows,
  onChange,
  errors = {},
}: {
  rows: ChainRow[];
  onChange: (rows: ChainRow[]) => void;
  errors?: Record<string, string>;
}) {
  const error = Object.entries(errors).find(([k]) => k.startsWith("intermediary_ids"))?.[1];
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-slate-700">{messages.intermediaries}</legend>
      <p className="text-xs text-slate-600">{messages.intermediariesHint}</p>
      {rows.map((r, i) => (
        <div key={r.key} className="flex items-center gap-2">
          <span className="w-5 text-center text-sm text-slate-500">
            {(i + 1).toLocaleString("fa-IR")}
          </span>
          <div className="min-w-0 flex-1">
            <PersonPicker
              value={r.person}
              onChange={(person) =>
                onChange(rows.map((x) => (x.key === r.key ? { ...x, person } : x)))
              }
            />
          </div>
          <Button
            aria-label={messages.moveUp}
            title={messages.moveUp}
            className="w-10 px-0"
            disabled={i === 0}
            onClick={() => {
              const next = [...rows];
              [next[i - 1], next[i]] = [next[i], next[i - 1]];
              onChange(next);
            }}
          >
            ↑
          </Button>
          <Button
            aria-label={`${messages.remove} ${r.person?.full_name ?? messages.intermediary}`}
            className="w-10 px-0"
            onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
          >
            ×
          </Button>
        </div>
      ))}
      <Button onClick={() => onChange([...rows, { key: -Date.now(), person: null }])}>
        + {messages.addIntermediary}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-overdue">
          {error}
        </p>
      )}
    </fieldset>
  );
}
