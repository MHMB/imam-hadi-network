"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import { toPersianDigits } from "@/lib/format";

import { normalizeNumber } from "./form";

/** Typing must stop this long before a filter is applied; Enter applies it at once. */
export const SEARCH_WAIT_MS = 2000;

/** Shared filter toolbar primitives — one inline, wrapping row across every
 * list page so filters never stack into full-width bands. */

export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

/** Local text that is reported once typing stops (or on Enter / clearing), so a
 * list isn't re-queried for every character. */
function useSettled(value: string, commit: (v: string) => void) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  const latest = useRef(commit);
  latest.current = (v) => {
    sent.current = v;
    commit(v);
  };

  // The filter changed elsewhere (back button, a clamp): show it.  Our own
  // change coming back must not overwrite letters typed in the meantime.
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setText(value);
  }, [value]);
  const pending = text !== value;
  useEffect(() => {
    if (!pending) return;
    const h = setTimeout(() => latest.current(text), text === "" ? 0 : SEARCH_WAIT_MS);
    return () => clearTimeout(h);
  }, [text, pending]);

  return { text, setText, flush: () => pending && latest.current(text), pending };
}

export function FilterSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  const { text, setText, flush, pending } = useSettled(value, onChange);
  return (
    <span className="relative min-w-[180px] flex-1">
      <input
        type="search"
        inputMode="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && flush()}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="h-10 w-full rounded-lg border border-slate-200 bg-white px-4 text-sm shadow-sm focus:border-slate-900 focus:outline-none"
      />
      {pending && text !== "" && (
        <span
          aria-hidden
          className="pointer-events-none absolute end-10 top-3 h-4 w-4 animate-spin rounded-full border-2 border-slate-200 border-t-slate-500 motion-reduce:animate-none"
        />
      )}
    </span>
  );
}

export function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="relative inline-flex items-center">
      <span className="pointer-events-none absolute start-3 text-xs text-slate-400">{label}:</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="h-10 cursor-pointer rounded-lg border border-slate-200 bg-white pe-8 ps-14 text-sm text-slate-800 shadow-sm focus:border-slate-900 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Boolean filter pill (verified / has-debt …). */
export function FilterToggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        "h-10 rounded-lg border px-4 text-sm font-medium transition-colors",
        active
          ? "border-slate-900 bg-slate-900 text-white"
          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

/** Numeric filter with a leading label + trailing unit (e.g. "سررسید تا N روز"). */
export function FilterNumber({
  label,
  unit,
  value,
  onChange,
  min = 0,
  max,
  placeholder,
}: {
  label: string;
  unit?: string;
  value: number | "";
  onChange: (v: number | "") => void;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  // Text, not type=number: a Persian keyboard types ۰–۹, which number inputs refuse.
  const { text, setText, flush } = useSettled(value === "" ? "" : toPersianDigits(value), (v) => {
    const digits = normalizeNumber(v);
    onChange(digits === "" ? "" : Math.min(Math.max(min, Number(digits)), max ?? Infinity));
  });
  return (
    <label className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm shadow-sm focus-within:border-slate-900">
      <span className="text-xs text-slate-400">{label}:</span>
      <input
        type="text"
        inputMode="numeric"
        value={text}
        placeholder={placeholder}
        onChange={(e) =>
          setText(toPersianDigits(normalizeNumber(e.target.value).replace(/\D/g, "").slice(0, 5)))
        }
        onKeyDown={(e) => e.key === "Enter" && flush()}
        aria-label={label}
        className="w-14 bg-transparent text-center text-slate-800 focus:outline-none"
      />
      {unit && <span className="text-xs text-slate-400">{unit}</span>}
    </label>
  );
}
