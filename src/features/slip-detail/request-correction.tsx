"use client";

import { clsx } from "clsx";
import { PencilLine } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Bi } from "@/components/layout/bi";
import { useCurrentFarm } from "@/components/layout/farm-gate";
import { ItemPicker } from "@/components/slip/item-picker";
import { ClassSelect } from "@/components/slip/class-select";
import { QtyInput } from "@/components/slip/qty-input";
import { DR_COUNTS, drCountsSchema, type DrCount } from "@/features/daily-report/schema";
import { api, ApiError } from "@/lib/api";
import type { CorrectionRequestInput } from "@/lib/api/types";
import { useApiMutation } from "@/lib/api/queries";
import { fmtQty, parseQty } from "@/lib/format";
import { t, type MsgId, type MsgValues } from "@/lib/i18n";
import { enterToNext } from "@/lib/keyboard/focus";
import { toFieldErrors } from "@/lib/validation";
import type { DrCounts, Item, ItemClass, Slip } from "@/types/domain";
import { lineQty } from "./util";

type Mode = "qty" | "add" | "remove";

/**
 * F7 — the Farm User can't change a saved slip; they ask the Accounts Admin with a reason: a line's right quantity,
 * a missed item (T09), a line to take off (T10), or — on a Daily Report — the right counts (T09).
 */
export function RequestCorrectionDialog({ slip, items, onSent }: { slip: Slip; items: Map<string, Item>; onSent: () => void }) {
  const { userName } = useCurrentFarm();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const firstRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const isDr = slip.type === "DR";
  // A received transfer's IGP can only hold what the OGP sent; a slip with no lines can only get a new one.
  const canAdd = !isDr && !(slip.type === "IGP" && slip.transferId);
  // One line must stay on a slip; to drop everything, the slip is cancelled.
  const canRemove = canAdd && slip.lines.length > 1;
  const modes: Mode[] = ["qty", ...(canAdd ? (["add"] as const) : []), ...(canRemove ? (["remove"] as const) : [])];
  const [mode, setMode] = useState<Mode>(slip.lines.length === 0 && canAdd ? "add" : "qty");
  const [line, setLine] = useState(0);
  const [qty, setQty] = useState("");
  const [newItem, setNewItem] = useState<Item | null>(null);
  const [bags, setBags] = useState("");
  const [itemClass, setItemClass] = useState<ItemClass | "">("");
  const [counts, setCounts] = useState<Record<DrCount, string>>(() => startCounts(slip));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<{ id: MsgId; values?: MsgValues } | null>(null);
  const mutation = useApiMutation(api.requestCorrection);

  if (!isDr && slip.lines.length === 0 && !canAdd) return null;
  const item = mode === "add" ? newItem : items.get(slip.lines[line]?.itemId ?? "");
  const onSlip = new Set(slip.lines.map((l) => l.itemId));

  function reset() {
    setQty("");
    setNewItem(null);
    setBags("");
    setItemClass("");
    setReason("");
    setCounts(startCounts(slip));
    setError(null);
  }

  function open() {
    dialogRef.current?.showModal();
    // autoFocus does nothing in a <dialog> opened later.
    (firstRef.current ?? dialogRef.current?.querySelector<HTMLElement>("select, input"))?.focus();
  }

  async function send() {
    let input: CorrectionRequestInput;
    if (isDr) {
      const parsed = Object.fromEntries(DR_COUNTS.map((k) => [k, counts[k].trim() === "" ? NaN : Number(counts[k])])) as DrCounts;
      const result = drCountsSchema.safeParse(parsed);
      if (!result.success) {
        const e = toFieldErrors(result.error)[0];
        return setError({ id: e.id, values: e.values });
      }
      if (DR_COUNTS.every((k) => result.data[k] === slip[k])) return setError({ id: "detail.noChange" });
      input = { slipId: slip.id, counts: result.data, reason, requestedBy: userName };
    } else if (mode === "add") {
      if (!newItem) return setError({ id: "err.pickItem" });
      const requestedQty = parseQty(qty);
      if (requestedQty === null || requestedQty <= 0) return setError({ id: "err.qtyAboveZero" });
      const b = newItem.isFeed ? parseQty(bags) : undefined;
      if (newItem.isFeed && (b === null || b === undefined || b < 1)) return setError({ id: "err.bagsRequired" });
      input = { slipId: slip.id, itemId: newItem.id, requestedQty, ...(newItem.isFeed ? { bags: b ?? 0 } : {}), ...(itemClass ? { itemClass } : {}), reason, requestedBy: userName };
    } else if (mode === "remove") {
      input = { slipId: slip.id, lineIndex: line, remove: true, reason, requestedBy: userName };
    } else {
      const requestedQty = parseQty(qty);
      if (requestedQty === null) return setError({ id: "err.qtyAboveZero" });
      input = { slipId: slip.id, lineIndex: line, requestedQty, reason, requestedBy: userName };
    }
    if (!reason.trim()) return setError({ id: "err.enterReason" });
    try {
      await mutation.mutateAsync(input);
      dialogRef.current?.close();
      reset();
      onSent();
    } catch (e) {
      setError(e instanceof ApiError ? { id: e.id, values: e.values } : { id: "err.notSaved" });
    }
  }

  return (
    <>
      <button type="button" className="btn" onClick={open}>
        <PencilLine size={18} aria-hidden />
        <Bi id="detail.requestCorrection" inline />
      </button>
      <dialog ref={dialogRef} className="sheet" aria-labelledby={titleId}>
        <form
          method="dialog"
          className="flex flex-col gap-3 p-4"
          onKeyDown={enterToNext}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <h2 id={titleId} className="text-lg font-semibold">
            <Bi id="detail.requestCorrection" />
          </h2>

          {isDr ? (
            <div className="grid grid-cols-2 gap-3">
              {DR_COUNTS.map((k, i) => (
                <label key={k} className="flex flex-col gap-1 text-sm font-medium">
                  <Bi id={`dr.${k}`} />
                  <input
                    ref={i === 0 ? (el) => void (firstRef.current = el) : undefined}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className="input input-num"
                    value={counts[k]}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^\d]/g, "");
                      setCounts((c) => ({ ...c, [k]: v }));
                      setError(null);
                    }}
                  />
                  <span className="num text-xs text-muted">
                    <Bi id="detail.currentQty" inline />: {fmtQty(slip[k])}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <>
              {modes.length > 1 && slip.lines.length > 0 && (
                <div className="flex gap-1" role="radiogroup" aria-label={t("detail.requestCorrection").en}>
                  {modes.map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={mode === m}
                      className={clsx("btn flex-1 px-2 text-sm", mode === m && "btn-primary")}
                      onClick={() => {
                        setMode(m);
                        setQty("");
                        setError(null);
                      }}
                    >
                      <Bi id={m === "qty" ? "detail.changeQty" : m === "add" ? "detail.addItem" : "detail.removeItem"} inline />
                    </button>
                  ))}
                </div>
              )}
              {mode !== "add" ? (
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <Bi id="detail.line" />
                  <select
                    ref={(el) => void (firstRef.current = el)}
                    className="input"
                    value={line}
                    onChange={(e) => setLine(Number(e.target.value))}
                  >
                    {slip.lines.map((l, i) => (
                      <option key={i} value={i}>
                        {i + 1}. {items.get(l.itemId)?.name} — {fmtQty(lineQty(slip, i))}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="flex flex-col gap-1 text-sm font-medium">
                  <span id={`${titleId}-item`}>
                    <Bi id="line.item" />
                  </span>
                  <ItemPicker
                    name="add.item"
                    item={newItem}
                    onPick={(i) => {
                      setNewItem(i);
                      setError(null);
                    }}
                    farmId={slip.farmId}
                    labelledBy={`${titleId}-item`}
                    filter={(i) => i.active && !onSlip.has(i.id)}
                  />
                </div>
              )}
              {mode !== "remove" && (
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <Bi id={mode === "add" ? "line.qty" : "detail.newQty"} />
                  <QtyInput
                    value={qty}
                    onChange={(v) => {
                      setQty(v);
                      setError(null);
                    }}
                    suffix={item ? t(`unit.${item.unit}`).en : undefined}
                  />
                </label>
              )}
              {mode === "add" && newItem?.isFeed && (
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <Bi id="line.bags" />
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className="input input-num"
                    value={bags}
                    onChange={(e) => {
                      setBags(e.target.value.replace(/[^\d]/g, ""));
                      setError(null);
                    }}
                  />
                </label>
              )}
              {mode === "add" && (
                <label className="flex flex-col gap-1 text-sm font-medium">
                  <Bi id="line.class" />
                  <ClassSelect value={itemClass} onChange={setItemClass} />
                </label>
              )}
            </>
          )}

          <label className="flex flex-col gap-1 text-sm font-medium">
            <Bi id="detail.reason" />
            <textarea
              dir="auto"
              rows={2}
              className="input py-2"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger">
              <Bi id={error.id} values={error.values} inline />
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
              <Bi id="common.close" inline />
            </button>
            <button type="submit" className="btn btn-primary" disabled={mutation.isPending}>
              <Bi id="detail.send" inline />
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

function startCounts(slip: Slip): Record<DrCount, string> {
  return Object.fromEntries(DR_COUNTS.map((k) => [k, slip.type === "DR" ? String(slip[k]) : ""])) as Record<DrCount, string>;
}
