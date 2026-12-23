"use client";

import { Plus, Trash2, X } from "lucide-react";
import { clsx } from "clsx";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Bi } from "@/components/layout/bi";
import { DataTable, type Column } from "@/components/ui/data-table";
import { LoadError, SkeletonRows } from "@/components/ui/skeleton";
import { filterItems } from "@/features/farm/farm-stock";
import { api, ApiError } from "@/lib/api";
import { useApiMutation, useCategories, useFarms, useItemRequests, useItems } from "@/lib/api/queries";
import { fmtStamp } from "@/lib/dates";
import { t, tInline, type MsgId } from "@/lib/i18n";
import { UNITS, type Item, type ItemRequest, type Unit } from "@/types/domain";
import { ResetOnHide, useOnHide } from "@/lib/on-hide";
import { CategoriesSetup } from "./categories-setup";

type Draft = Omit<Item, "id" | "number" | "aliases"> & { id?: string; aliases: string; requestId?: string };

const toDraft = (item?: Item): Draft =>
  item
    ? { ...item, aliases: item.aliases.join(", ") }
    : { name: "", nameUr: "", aliases: "", category: "", unit: "QTY", isFeed: false, active: true };

const fromRequest = (r: ItemRequest): Draft => ({
  name: r.name,
  nameUr: r.nameUr,
  aliases: "",
  category: r.category,
  unit: r.unit,
  isFeed: false,
  active: true,
  requestId: r.id,
});

/**
 * A9 — the item list (name, Urdu name, aliases, category, unit, active). An edit drawer opens on the right.
 * "Categories" (?show=categories) lists the categories and adds new ones (T17).
 * "Requested" (?show=requested, the dashboard tile) lists farms' new-item requests to approve or reject (client #30).
 */
export function ItemsSetup() {
  const items = useItems();
  const allCategories = useCategories().data;
  const requests = useItemRequests({ status: "pending" });
  const farms = useFarms().data ?? [];
  const router = useRouter();
  const pathname = usePathname();
  const show = useSearchParams().get("show");
  const tab = show === "requested" || show === "categories" ? show : "items";
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<DeleteResult | null>(null);
  useOnHide(() => {
    setDraft(null);
    setSelected(new Set());
    setResult(null);
  });

  if (items.isError) return <LoadError onRetry={() => items.refetch()} />;
  const categories = [...new Set((items.data ?? []).map((i) => i.category))].sort();
  const rows = filterItems(items.data ?? [], query, category, true);

  const farmName = (id: string) => farms.find((f) => f.id === id)?.name ?? id;
  const requestColumns: Column<ItemRequest>[] = [
    { key: "at", header: <Bi id="slip.postedOn" />, cell: (r) => <span className="num whitespace-nowrap">{fmtStamp(r.at)}</span>, sortValue: (r) => r.at },
    { key: "farm", header: <Bi id="col.farm" />, cell: (r) => farmName(r.farmId), sortValue: (r) => farmName(r.farmId) },
    { key: "by", header: <Bi id="items.requestedBy" />, cell: (r) => r.requestedBy },
    { key: "name", header: <Bi id="items.nameEn" />, cell: (r) => <span className="font-medium">{r.name}</span>, sortValue: (r) => r.name },
    { key: "nameUr", header: <Bi id="items.nameUr" />, cell: (r) => <span lang="ur" dir="rtl">{r.nameUr}</span> },
    { key: "category", header: <Bi id="filter.category" />, cell: (r) => r.category, sortValue: (r) => r.category },
    { key: "unit", header: <Bi id="line.unit" />, cell: (r) => t(`unit.${r.unit}`).en },
  ];
  const pending = requests.data ?? [];

  const shownIds = rows.map((i) => i.id);
  const allShown = shownIds.length > 0 && shownIds.every((id) => selected.has(id));
  const toggle = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const onDeleted = (r: DeleteResult) => {
    setResult(r);
    setSelected(new Set());
  };

  const columns: Column<Item>[] = [
    {
      key: "select",
      header: (
        <input
          type="checkbox"
          className="size-5"
          aria-label={tInline("items.selectAll")}
          checked={allShown}
          onChange={(e) => toggle(shownIds, e.target.checked)}
        />
      ),
      cell: (i) => (
        // Clicking or pressing Enter / Space on the box selects; it never opens the edit drawer.
        <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            className="size-5"
            data-select-item={i.id}
            aria-label={tInline("items.select", { name: i.name })}
            checked={selected.has(i.id)}
            onChange={(e) => toggle([i.id], e.target.checked)}
          />
        </span>
      ),
    },
    { key: "number", header: <Bi id="col.no" />, cell: (i) => <span className="num">{i.number}</span>, sortValue: (i) => i.number, align: "right" },
    { key: "name", header: <Bi id="items.nameEn" />, cell: (i) => <span className="font-medium">{i.name}</span>, sortValue: (i) => i.name },
    { key: "nameUr", header: <Bi id="items.nameUr" />, cell: (i) => <span lang="ur" dir="rtl">{i.nameUr}</span> },
    { key: "aliases", header: <Bi id="items.aliases" />, cell: (i) => <span className="text-muted">{i.aliases.join(", ")}</span> },
    { key: "category", header: <Bi id="filter.category" />, cell: (i) => i.category, sortValue: (i) => i.category },
    { key: "unit", header: <Bi id="line.unit" />, cell: (i) => t(`unit.${i.unit}`).en, sortValue: (i) => i.unit },
    {
      key: "active",
      header: <Bi id="farms.active" />,
      cell: (i) => <Bi id={i.active ? "farms.active" : "farms.inactive"} inline />,
      sortValue: (i) => Number(i.active),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">
          <Bi id="nav.items" />
        </h1>
        <button type="button" className="btn btn-primary" onClick={() => setDraft(toDraft())}>
          <Plus size={18} aria-hidden />
          <Bi id="items.add" inline />
        </button>
      </div>
      <div role="tablist" className="flex gap-2">
        {(["items", "categories", "requested"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={clsx("btn min-h-10", tab === id && "btn-primary", id === "requested" && pending.length > 0 && tab !== id && "border-warning bg-warning-bg")}
            onClick={() => router.replace(id === "items" ? pathname : `${pathname}?show=${id}`)}
          >
            {id === "requested" ? (
              <Bi id="items.showRequested" values={{ n: String(pending.length) }} inline />
            ) : (
              <Bi id={id === "categories" ? "cat.tab" : "items.showItems"} inline />
            )}
          </button>
        ))}
      </div>
      {tab === "categories" ? (
        <ResetOnHide>
          <CategoriesSetup />
        </ResetOnHide>
      ) : tab === "requested" ? (
        requests.isError ? (
          <LoadError onRetry={() => requests.refetch()} />
        ) : !requests.data ? (
          <SkeletonRows rows={4} />
        ) : pending.length === 0 ? (
          <p className="card p-4 text-muted">
            <Bi id="items.noRequests" />
          </p>
        ) : (
          <DataTable rows={pending} columns={requestColumns} rowKey={(r) => r.id} onOpen={(r) => setDraft(fromRequest(r))} initialSort={{ key: "at", dir: "desc" }} />
        )
      ) : (
        <>
          <div className="card flex flex-wrap items-end gap-3 p-3 text-sm">
            <label className="flex min-w-56 flex-1 flex-col gap-1">
              <Bi id="filter.item" />
              <input type="search" data-search dir="auto" className="input min-h-10" placeholder={tInline("line.searchHint")} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <label className="flex w-48 flex-col gap-1">
              <Bi id="filter.category" />
              <select className="input min-h-10" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{tInline("stock.allCategories")}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {result && (
            <div role="status" className="card flex flex-col gap-1 p-3 text-sm">
              <Bi id="items.deleted" values={{ n: String(result.deleted) }} />
              {result.kept.length > 0 && (
                <p className="font-medium text-warning">
                  <Bi id="items.keptUsed" values={{ names: result.kept.join(", ") }} />
                </p>
              )}
            </div>
          )}
          {selected.size > 0 && (
            <div className="card flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className="num font-medium">
                <Bi id="items.selected" values={{ n: String(selected.size) }} inline />
              </span>
              <DeleteItems ids={[...selected]} label="items.deleteSelected" onDone={onDeleted} />
              <button type="button" className="btn min-h-10" onClick={() => setSelected(new Set())}>
                <Bi id="items.clearSelection" inline />
              </button>
            </div>
          )}
          {!items.data ? (
            <SkeletonRows rows={8} />
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(i) => i.id}
              onOpen={(i) => setDraft(toDraft(items.data!.find((x) => x.id === i.id)))}
              initialSort={{ key: "name", dir: "asc" }}
            />
          )}
        </>
      )}
      {draft && (
        <ItemDrawer
          key={draft.requestId ?? draft.id ?? "new"}
          initial={draft}
          categories={allCategories ?? categories}
          onClose={() => setDraft(null)}
          onDeleted={(r) => {
            onDeleted(r);
            setDraft(null);
          }}
        />
      )}
    </div>
  );
}

type DeleteResult = { deleted: number; kept: string[] };

/**
 * The Delete button and its confirm dialog (one item from the drawer, or the selected rows).
 * Focus starts on "Keep". The server deletes only never-used items and names the ones it kept.
 */
function DeleteItems({ ids, label, onDone }: { ids: string[]; label: MsgId; onDone: (r: DeleteResult) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [error, setError] = useState<MsgId | null>(null);
  const mutation = useApiMutation(api.deleteItems);

  return (
    <>
      <button
        type="button"
        className="btn min-h-10 text-danger"
        onClick={() => {
          setError(null);
          dialogRef.current?.showModal();
          keepRef.current?.focus();
        }}
      >
        <Trash2 size={18} aria-hidden />
        <Bi id={label} inline />
      </button>
      <dialog ref={dialogRef} className="sheet" aria-labelledby={titleId}>
        <form
          className="flex flex-col gap-3 p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await mutation.mutateAsync({ ids });
              dialogRef.current?.close();
              onDone(r);
            } catch (err) {
              setError(err instanceof ApiError ? err.id : "err.notSaved");
            }
          }}
        >
          <h2 id={titleId} className="text-lg font-semibold">
            <Bi id="items.deleteTitle" values={{ n: String(ids.length) }} />
          </h2>
          <p className="text-sm">
            <Bi id="items.deleteHint" />
          </p>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger">
              <Bi id={error} inline />
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button ref={keepRef} type="button" className="btn btn-primary" onClick={() => dialogRef.current?.close()}>
              <Bi id="items.keep" inline />
            </button>
            <button type="submit" className="btn border-danger text-danger" disabled={mutation.isPending}>
              <Bi id="items.confirmDelete" inline />
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

function ItemDrawer({
  initial,
  categories,
  onClose,
  onDeleted,
}: {
  initial: Draft;
  categories: string[];
  onClose: () => void;
  onDeleted: (r: DeleteResult) => void;
}) {
  const titleId = useId();
  const listId = useId();
  const [d, setD] = useState(initial);
  const [error, setError] = useState<MsgId | null>(null);
  const save = useApiMutation(api.saveItem);
  const approve = useApiMutation(api.approveItemRequest);
  const reject = useApiMutation(api.rejectItemRequest);
  const [rejectNote, setRejectNote] = useState("");
  const busy = save.isPending || approve.isPending || reject.isPending;
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  return (
    <aside
      role="dialog"
      aria-labelledby={titleId}
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col gap-3 overflow-y-auto border-l border-line bg-surface p-4 shadow-xl"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="flex items-center justify-between">
        <h2 id={titleId} className="text-lg font-semibold">
          <Bi id={d.requestId ? "items.reviewRequest" : d.id ? "items.edit" : "items.add"} />
        </h2>
        <button type="button" className="btn min-h-10" onClick={onClose} aria-label={tInline("common.close")}>
          <X size={18} aria-hidden />
        </button>
      </div>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const { requestId, ...item } = d;
            if (requestId) await approve.mutateAsync({ requestId, item: { ...item, aliases: d.aliases.split(",") } });
            else await save.mutateAsync({ ...item, aliases: d.aliases.split(","), by: "Accounts Admin" });
            onClose();
          } catch (err) {
            setError(err instanceof ApiError ? err.id : "err.notSaved");
          }
        }}
      >
        <label className="flex flex-col gap-1 text-sm font-medium">
          <Bi id="items.nameEn" />
          <input className="input" value={d.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          <Bi id="items.nameUr" />
          <input className="input" lang="ur" dir="rtl" value={d.nameUr} onChange={(e) => set({ nameUr: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          <Bi id="items.aliases" />
          <input className="input" dir="auto" value={d.aliases} onChange={(e) => set({ aliases: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          <Bi id="filter.category" />
          <input className="input" list={listId} value={d.category} onChange={(e) => set({ category: e.target.value })} />
          <datalist id={listId}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          <Bi id="line.unit" />
          <select className="input" value={d.unit} onChange={(e) => set({ unit: e.target.value as Unit })}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {tInline(`unit.${u}`)}
              </option>
            ))}
          </select>
          {d.id && (
            <span className="text-xs font-normal text-muted">
              <Bi id="items.unitLocked" inline />
            </span>
          )}
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={d.isFeed} onChange={(e) => set({ isFeed: e.target.checked })} />
          <Bi id="items.isFeed" inline />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={d.active} onChange={(e) => set({ active: e.target.checked })} />
          <Bi id="farms.active" inline />
        </label>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            <Bi id={error} inline />
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Bi id={d.requestId ? "items.approve" : "slip.save"} inline />
        </button>
      </form>
      {d.id && !d.requestId && (
        <div className="border-t border-line pt-3">
          <DeleteItems ids={[d.id]} label="items.delete" onDone={onDeleted} />
        </div>
      )}
      {d.requestId && (
        <form
          className="flex flex-col gap-2 border-t border-line pt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await reject.mutateAsync({ requestId: d.requestId!, note: rejectNote });
              onClose();
            } catch (err) {
              setError(err instanceof ApiError ? err.id : "err.notSaved");
            }
          }}
        >
          <label className="flex flex-col gap-1 text-sm font-medium">
            <Bi id="items.rejectNote" />
            <input className="input" dir="auto" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} />
          </label>
          <button type="submit" className="btn text-danger" disabled={busy}>
            <Bi id="items.reject" inline />
          </button>
        </form>
      )}
    </aside>
  );
}
