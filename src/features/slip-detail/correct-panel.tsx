"use client";

import { clsx } from "clsx";
import { Plus, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Bi } from "@/components/layout/bi";
import { ItemPicker } from "@/components/slip/item-picker";
import { QtyInput } from "@/components/slip/qty-input";
import { DR_COUNTS, drCountsSchema, eggsToStock, type DrCount } from "@/features/daily-report/schema";
import { api, ApiError } from "@/lib/api";
import { useApiMutation } from "@/lib/api/queries";
import { fmtQty, parseQty } from "@/lib/format";
import { t, type MsgId, type MsgValues } from "@/lib/i18n";
import { enterToNext } from "@/lib/keyboard/focus";
import { toFieldErrors } from "@/lib/validation";
import type { CorrectionRequest, DR, DrCounts, Item, Slip } from "@/types/domain";
import { lineQty } from "./util";

const ADMIN = "Accounts Admin";

type Props = {
  slip: Slip;
  items: Map<string, Item>;
  request?: CorrectionRequest;
  onClose: () => void;
  onSaved: (no: string) => void;
};
type Err = { id: MsgId; values?: MsgValues } | null;

/**
 * A3 Correct: the slip's lines with editable quantities and a required reason, showing before → after, a bin to
 * take a line off (T10) and (T09) "Add line" for a missed item. A Daily Report shows its counts instead. Saving creates a correction slip;
 * the original stays visible, marked corrected. Opened from A6 it is pre-filled with the farm's request.
 */
export function CorrectPanel(props: Props) {
  return props.slip.type === "DR" ? <DrCorrectPanel {...props} slip={props.slip} /> : <LinesCorrectPanel {...props} />;
}

type Added = { key: number; item: Item | null; qty: string; bags: string };

function LinesCorrectPanel({ slip, items, request, onClose, onSaved }: Props) {
  const asked = request?.kind === "qty" ? request : undefined;
  const [values, setValues] = useState(() =>
    slip.lines.map((_, i) => fmtQty(asked && asked.lineIndex === i ? (asked.requestedQty ?? 0) : lineQty(slip, i))),
  );
  // Feed lines: Bags can be corrected too (client #26).
  const isFeed = (i: number) => !!items.get(slip.lines[i].itemId)?.isFeed;
  const bagsOf = (i: number) => slip.lines[i].bags ?? 0;
  const [bags, setBags] = useState(() => slip.lines.map((_, i) => (bagsOf(i) ? String(bagsOf(i)) : "")));
  // T09: missed items as new lines; a farm's "add" request starts with its item filled in.
  const [added, setAdded] = useState<Added[]>(() =>
    request?.kind === "add"
      ? [{ key: 0, item: items.get(request.itemId ?? "") ?? null, qty: fmtQty(request.requestedQty ?? 0), bags: request.bags ? String(request.bags) : "" }]
      : [],
  );
  // T10: lines taken off; a farm's "remove" request starts with its line marked.
  const [removed, setRemoved] = useState<Set<number>>(
    () => new Set(request?.kind === "remove" && request.lineIndex !== undefined ? [request.lineIndex] : []),
  );
  const fixedLines = slip.type === "IGP" && !!slip.transferId; // a received transfer's IGP holds what the OGP sent
  const nextKey = useRef(1);
  const focusAdded = useRef(false);
  const tableRef = useRef<HTMLTableElement>(null);
  const hasFeed = slip.lines.some((_, i) => isFeed(i)) || added.some((a) => a.item?.isFeed);
  const [reason, setReason] = useState(request?.reason ?? "");
  const [error, setError] = useState<Err>(null);
  const mutation = useApiMutation(api.correctSlip);

  // "Add line" → straight into the new line's item search.
  useEffect(() => {
    if (!focusAdded.current) return;
    focusAdded.current = false;
    const boxes = tableRef.current?.querySelectorAll<HTMLInputElement>('[data-kind="item"]');
    boxes?.[boxes.length - 1]?.focus();
  }, [added.length]);

  const changes = slip.lines.flatMap((_, i) => {
    if (removed.has(i)) return [];
    const next = parseQty(values[i]);
    const nextBags = isFeed(i) ? (parseQty(bags[i]) ?? 0) : bagsOf(i);
    if (next === null || (next === lineQty(slip, i) && nextBags === bagsOf(i))) return [];
    return [{ index: i, qty: next, ...(nextBags !== bagsOf(i) ? { bags: nextBags } : {}) }];
  });

  const update = (key: number, patch: Partial<Added>) => {
    setAdded((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setError(null);
  };

  async function save() {
    const add: { itemId: string; qty: number; bags?: number }[] = [];
    for (const a of added) {
      if (!a.item && !a.qty.trim()) continue; // an empty new line is ignored
      if (!a.item) return setError({ id: "err.pickItem" });
      const qty = parseQty(a.qty);
      if (qty === null || qty <= 0) return setError({ id: "err.qtyAboveZero" });
      const b = a.item.isFeed ? parseQty(a.bags) : undefined;
      if (a.item.isFeed && (b === null || b === undefined || b < 1)) return setError({ id: "err.bagsRequired" });
      add.push({ itemId: a.item.id, qty, ...(a.item.isFeed ? { bags: b ?? 0 } : {}) });
    }
    if (changes.length === 0 && add.length === 0 && removed.size === 0) return setError({ id: "detail.noChange" });
    if (!reason.trim()) return setError({ id: "err.enterReason" });
    try {
      const corrected = await mutation.mutateAsync({
        slipId: slip.id,
        lines: changes,
        ...(add.length ? { add } : {}),
        ...(removed.size ? { remove: [...removed] } : {}),
        reason,
        by: ADMIN,
        requestId: request?.id,
      });
      onSaved(corrected.no);
    } catch (e) {
      setError(e instanceof ApiError ? { id: e.id, values: e.values } : { id: "err.notSaved" });
    }
  }

  const onSlip = new Set(slip.lines.map((l) => l.itemId));

  return (
    <form
      className="card flex flex-col gap-3 border-sis p-4"
      onKeyDown={enterToNext}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="font-semibold">
        <Bi id="detail.correct" />
      </h2>
      <div className="overflow-x-auto">
        <table ref={tableRef} className="table">
          <thead>
            <tr>
              <th>
                <Bi id="line.srNo" />
              </th>
              <th>
                <Bi id="line.item" />
              </th>
              <th className="text-right">
                <Bi id="detail.currentQty" />
              </th>
              <th className="text-right">
                <Bi id="detail.newQty" />
              </th>
              <th className="text-right">
                <Bi id="detail.difference" />
              </th>
              {hasFeed && (
                <th className="text-right">
                  <Bi id="line.bags" />
                </th>
              )}
              {!fixedLines && <th />}
            </tr>
          </thead>
          <tbody>
            {slip.lines.map((l, i) => {
              const item = items.get(l.itemId);
              const before = lineQty(slip, i);
              const gone = removed.has(i);
              const next = gone ? 0 : parseQty(values[i]);
              const diff = next === null ? 0 : next - before;
              return (
                <tr key={i} className={clsx(gone ? "bg-danger-bg" : diff !== 0 && "bg-primary-soft")}>
                  <td className="num">{i + 1}</td>
                  <td className={clsx(gone && "line-through")}>{item?.name}</td>
                  <td className="num text-right">{fmtQty(before)}</td>
                  <td className="w-40">
                    {gone ? (
                      <span className="text-sm font-semibold text-danger">
                        <Bi id="detail.removed" inline />
                      </span>
                    ) : (
                      <QtyInput
                        value={values[i]}
                        onChange={(v) => {
                          setValues((vs) => vs.map((x, k) => (k === i ? v : x)));
                          setError(null);
                        }}
                        suffix={item ? t(`unit.${item.unit}`).en : undefined}
                        autoFocus={(!request || request.kind === "qty") && i === (asked?.lineIndex ?? 0)}
                        aria-label={`${i + 1}. ${item?.name ?? ""}`}
                      />
                    )}
                  </td>
                  <td className="num text-right font-semibold">{diff === 0 ? "" : `${diff > 0 ? "+" : ""}${fmtQty(diff)}`}</td>
                  {hasFeed && (
                    <td className="w-28">
                      {isFeed(i) && !gone && (
                        <BagsInput
                          value={bags[i]}
                          onChange={(v) => {
                            setBags((bs) => bs.map((x, k) => (k === i ? v : x)));
                            setError(null);
                          }}
                          label={`${i + 1}. ${t("line.bags").en}`}
                        />
                      )}
                    </td>
                  )}
                  {!fixedLines && (
                    <td>
                      {(gone || slip.lines.length - removed.size > 1) && (
                        <button
                          type="button"
                          className="btn min-h-10 px-2"
                          aria-label={`${t(gone ? "detail.undoRemove" : "detail.removeLine").en} ${i + 1}`}
                          title={t(gone ? "detail.undoRemove" : "detail.removeLine").en}
                          onClick={() => {
                            setRemoved((r) => {
                              const n = new Set(r);
                              if (gone) n.delete(i);
                              else n.add(i);
                              return n;
                            });
                            setError(null);
                          }}
                        >
                          {gone ? <Undo2 size={18} aria-hidden /> : <Trash2 size={18} aria-hidden />}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
            {added.map((a, k) => {
              const n = slip.lines.length + k + 1;
              const qty = parseQty(a.qty);
              const others = new Set(added.filter((x) => x.key !== a.key && x.item).map((x) => x.item!.id));
              return (
                <tr key={a.key} className="bg-primary-soft">
                  <td className="num">
                    {n}
                    <div className="text-xs font-semibold text-primary">
                      <Bi id="detail.newLine" inline />
                    </div>
                  </td>
                  <td className="min-w-56">
                    <ItemPicker
                      name={`add.${k}.item`}
                      item={a.item}
                      onPick={(item) => update(a.key, { item })}
                      farmId={slip.farmId}
                      filter={(i) => i.active && !onSlip.has(i.id) && !others.has(i.id)}
                    />
                  </td>
                  <td className="num text-right">—</td>
                  <td className="w-40">
                    <QtyInput
                      value={a.qty}
                      onChange={(v) => update(a.key, { qty: v })}
                      suffix={a.item ? t(`unit.${a.item.unit}`).en : undefined}
                      autoFocus={request?.kind === "add" && k === 0}
                      aria-label={`${n}. ${a.item?.name ?? t("line.item").en}`}
                    />
                  </td>
                  <td className="num text-right font-semibold">{qty ? `+${fmtQty(qty)}` : ""}</td>
                  {hasFeed && (
                    <td className="w-28">
                      {a.item?.isFeed && <BagsInput value={a.bags} onChange={(v) => update(a.key, { bags: v })} label={`${n}. ${t("line.bags").en}`} />}
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="btn min-h-10 px-2"
                      aria-label={`${t("detail.removeLine").en} ${n}`}
                      onClick={() => setAdded((rows) => rows.filter((r) => r.key !== a.key))}
                    >
                      <X size={18} aria-hidden />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!fixedLines && (
        <div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              focusAdded.current = true;
              setAdded((rows) => [...rows, { key: nextKey.current++, item: null, qty: "", bags: "" }]);
            }}
          >
            <Plus size={18} aria-hidden />
            <Bi id="detail.addLine" inline />
          </button>
        </div>
      )}
      <ReasonField value={reason} onChange={setReason} />
      <Footer error={error} pending={mutation.isPending} onClose={onClose} />
    </form>
  );
}

/** T09: a Daily Report's seven counts, before → after; Eggs / Hatching Eggs to stock are worked out again. */
function DrCorrectPanel({ slip, request, onClose, onSaved }: Props & { slip: DR }) {
  const start = request?.kind === "dr" && request.drCounts ? request.drCounts : slip;
  const [values, setValues] = useState<Record<DrCount, string>>(
    () => Object.fromEntries(DR_COUNTS.map((k) => [k, String(start[k])])) as Record<DrCount, string>,
  );
  const [reason, setReason] = useState(request?.reason ?? "");
  const [error, setError] = useState<Err>(null);
  const mutation = useApiMutation(api.correctSlip);

  const parsed = Object.fromEntries(DR_COUNTS.map((k) => [k, values[k].trim() === "" ? NaN : Number(values[k])])) as DrCounts;
  const ok = (n: number) => Number.isFinite(n);
  const stockAfter = DR_COUNTS.slice(0, 4).every((k) => ok(parsed[k])) ? eggsToStock(parsed) : null;

  async function save() {
    const result = drCountsSchema.safeParse(parsed);
    if (!result.success) {
      const e = toFieldErrors(result.error)[0];
      return setError({ id: e.id, values: e.values });
    }
    if (DR_COUNTS.every((k) => result.data[k] === slip[k])) return setError({ id: "detail.noChange" });
    if (!reason.trim()) return setError({ id: "err.enterReason" });
    try {
      const corrected = await mutation.mutateAsync({ slipId: slip.id, lines: [], counts: result.data, reason, by: ADMIN, requestId: request?.id });
      onSaved(corrected.no);
    } catch (e) {
      setError(e instanceof ApiError ? { id: e.id, values: e.values } : { id: "err.notSaved" });
    }
  }

  return (
    <form
      className="card flex flex-col gap-3 border-sis p-4"
      onKeyDown={enterToNext}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="font-semibold">
        <Bi id="detail.correct" />
      </h2>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th />
              <th className="text-right">
                <Bi id="detail.currentQty" />
              </th>
              <th className="text-right">
                <Bi id="detail.rightCount" />
              </th>
              <th className="text-right">
                <Bi id="detail.difference" />
              </th>
            </tr>
          </thead>
          <tbody>
            {DR_COUNTS.map((k, i) => {
              const next = parsed[k];
              const diff = ok(next) ? next - slip[k] : 0;
              return (
                <tr key={k} className={clsx(diff !== 0 && "bg-primary-soft")}>
                  <td>
                    <Bi id={`dr.${k}`} />
                  </td>
                  <td className="num text-right">{fmtQty(slip[k])}</td>
                  <td className="w-40">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      className="input input-num"
                      value={values[k]}
                      autoFocus={i === 0}
                      aria-label={t(`dr.${k}`).en}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^\d]/g, "");
                        setValues((vs) => ({ ...vs, [k]: v }));
                        setError(null);
                      }}
                    />
                  </td>
                  <td className="num text-right font-semibold">{diff === 0 ? "" : `${diff > 0 ? "+" : ""}${fmtQty(diff)}`}</td>
                </tr>
              );
            })}
            <tr className="border-t-2 border-line">
              <td className="font-semibold">
                <Bi id="dr.toStock" />
              </td>
              <td className="num text-right">{fmtQty(eggsToStock(slip))}</td>
              <td className="num text-right font-semibold">{stockAfter === null ? "" : fmtQty(stockAfter)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <ReasonField value={reason} onChange={setReason} />
      <Footer error={error} pending={mutation.isPending} onClose={onClose} />
    </form>
  );
}

function BagsInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className="input input-num"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
      aria-label={label}
    />
  );
}

function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      <Bi id="detail.reason" />
      <input dir="auto" className="input" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Footer({ error, pending, onClose }: { error: Err; pending: boolean; onClose: () => void }) {
  return (
    <>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          <Bi id={error.id} values={error.values} inline />
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" className="btn" onClick={onClose}>
          <Bi id="common.close" inline />
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Bi id="detail.saveCorrection" inline />
        </button>
      </div>
    </>
  );
}
