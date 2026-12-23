"use client";

import { Plus } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Bi } from "@/components/layout/bi";
import { DataTable, type Column } from "@/components/ui/data-table";
import { LoadError, SkeletonRows } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { useApiMutation, useCategories, useItems } from "@/lib/api/queries";
import type { MsgId } from "@/lib/i18n";

type Row = { name: string; items: number };

const columns: Column<Row>[] = [
  { key: "name", header: <Bi id="filter.category" />, cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
  { key: "items", header: <Bi id="nav.items" />, cell: (r) => <span className="num">{r.items.toLocaleString("en-US")}</span>, sortValue: (r) => r.items, align: "right" },
];

/** A9 "Categories" tab (T17): every category with its number of items, and a box to add a new one. */
export function CategoriesSetup() {
  const categories = useCategories();
  const items = useItems();
  const add = useApiMutation(api.addCategory);
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [added, setAdded] = useState("");
  const [error, setError] = useState<MsgId | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (add.isPending) return;
    setError(null);
    setAdded("");
    try {
      setAdded(await add.mutateAsync({ name }));
      setName("");
    } catch (err) {
      setError(err instanceof ApiError ? err.id : "err.notSaved");
    }
    inputRef.current?.focus();
  }

  if (categories.isError || items.isError) {
    return (
      <LoadError
        onRetry={() => {
          void categories.refetch();
          void items.refetch();
        }}
      />
    );
  }
  const count = new Map<string, number>();
  for (const i of items.data ?? []) count.set(i.category, (count.get(i.category) ?? 0) + 1);

  return (
    <>
      <form className="card flex flex-wrap items-end gap-3 p-3 text-sm" onSubmit={onSubmit} autoComplete="off">
        <label className="flex min-w-56 flex-1 flex-col gap-1 font-medium">
          <Bi id="cat.new" />
          <input ref={inputRef} className="input" dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={add.isPending}>
          <Plus size={18} aria-hidden />
          <Bi id="cat.add" inline />
        </button>
        {error && (
          <p role="alert" className="w-full font-medium text-danger">
            <Bi id={error} inline />
          </p>
        )}
        {added && (
          <p role="status" className="w-full">
            <Bi id="cat.added" values={{ name: added }} />
          </p>
        )}
      </form>
      {!categories.data || !items.data ? (
        <SkeletonRows rows={8} />
      ) : (
        <DataTable
          rows={categories.data.map((c) => ({ name: c, items: count.get(c) ?? 0 }))}
          columns={columns}
          rowKey={(r) => r.name}
          initialSort={{ key: "name", dir: "asc" }}
        />
      )}
    </>
  );
}
