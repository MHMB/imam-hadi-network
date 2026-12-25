"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api/client";

/**
 * Per-endpoint React Query hooks.
 *
 * Naming: every key starts with the endpoint root so invalidations are easy
 * (`['persons', ...]` invalidates the entire person tree at once).
 */

export function useKpi() {
  return useQuery({ queryKey: ["kpi"], queryFn: api.kpi });
}

export function useTopics(year?: number) {
  return useQuery({
    queryKey: ["topics", year ?? null],
    queryFn: () => api.topics({ year }),
  });
}

export function usePersons(params: Parameters<typeof api.persons>[0] = {}) {
  return useQuery({
    queryKey: ["persons", params],
    queryFn: () => api.persons(params),
  });
}

export function useGuarantorOptions() {
  return useQuery({
    queryKey: ["persons", "guarantor-options"],
    queryFn: () => api.guarantorOptions(),
    staleTime: 5 * 60_000,
  });
}

/** «شورای خادمین»; under "persons" so a person edit or merge refreshes it. */
export function useCouncil() {
  return useQuery({ queryKey: ["persons", "council"], queryFn: api.council });
}

export function useReceipts(loanId: number) {
  return useQuery({ queryKey: ["receipts", loanId], queryFn: () => api.receipts(loanId) });
}

export function usePerson(id: number | null | undefined) {
  return useQuery({
    queryKey: ["persons", id],
    queryFn: () => api.person(id as number),
    enabled: id != null,
  });
}

export function useLoans(params: Parameters<typeof api.loans>[0] = {}, enabled = true) {
  return useQuery({
    queryKey: ["loans", params],
    queryFn: () => api.loans(params),
    enabled,
  });
}

export function useLoan(id: number | null | undefined) {
  return useQuery({
    queryKey: ["loans", id],
    queryFn: () => api.loan(id as number),
    enabled: id != null,
  });
}

export function useImports(params: Parameters<typeof api.imports>[0] = {}) {
  return useQuery({
    queryKey: ["imports", params],
    queryFn: () => api.imports(params),
  });
}

export function useIssues(params: Parameters<typeof api.issues>[0] = {}) {
  return useQuery({
    queryKey: ["issues", params],
    queryFn: () => api.issues(params),
  });
}

export function useOverdueInstallments(params: Parameters<typeof api.overdueInstallments>[0] = {}) {
  return useQuery({
    queryKey: ["overdue", params],
    queryFn: () => api.overdueInstallments(params),
  });
}

/** Runs only once both ends of the range are chosen. */
export function useReport(from: string, to: string) {
  return useQuery({
    queryKey: ["analytics", "report", from, to],
    queryFn: () => api.report({ date_from: from, date_to: to }),
    enabled: from !== "" && to !== "" && from <= to,
  });
}

export function useCirculation() {
  return useQuery({ queryKey: ["analytics", "circulation"], queryFn: api.circulation });
}

/** Status-poll hook: refetches every 1.5s while the row is non-terminal. */
export function useImportPolling(id: number | null | undefined) {
  return useQuery({
    queryKey: ["imports", id],
    queryFn: () => api.import(id as number),
    enabled: id != null,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === "success" || s === "failed" ? false : 1500;
    },
  });
}

/** Upload mutation: returns the rows the server queued / deduped. */
export function useUploadImports() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ files, confirm }: { files: File[]; confirm?: boolean }) =>
      api.uploadImports(files, confirm),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["imports"] });
    },
  });
}

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Infinity });
}

export function useAudit(entity: "loan" | "person" | "payment" | "liaison", id: number | null) {
  return useQuery({
    queryKey: ["audit", entity, id],
    queryFn: () => api.audit(entity, id as number),
    enabled: id != null,
  });
}

export function usePayments(loanId: number | null) {
  return useQuery({
    queryKey: ["payments", loanId],
    queryFn: () => api.payments(loanId as number),
    enabled: loanId != null,
  });
}

export function useLiaisons() {
  return useQuery({ queryKey: ["liaisons"], queryFn: api.liaisons });
}

// Every money figure can move after a write: refresh all of them.
const WRITE_KEYS = [
  "kpi",
  "loans",
  "persons",
  "overdue",
  "topics",
  "analytics",
  "payments",
  "audit",
  "liaisons",
  "receipts",
];

/** A write that refreshes every dependent view on success. */
export function useWrite<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of WRITE_KEYS) qc.invalidateQueries({ queryKey: [key] });
    },
  });
}
