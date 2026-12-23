"use client";

import { SlipForm, type BaseInput, type BuiltInput, type SlipFormData } from "@/components/slip/slip-form";
import { SlipHeader } from "@/components/slip/slip-header";
import { SlipLines, type LineCol } from "@/components/slip/slip-lines";
import { api } from "@/lib/api";
import { isBlank, num, opt } from "../form-data";

// Quantity wide enough for "15,413 KG"; Purpose of Use wide enough for a full reason.
const cols: LineCol[] = [
  { key: "item", label: "line.nameOfItem", kind: "item", width: "minmax(7.5rem, 2fr)", required: true },
  // − Issue (default) / + Add: this line takes stock out, or puts it in.
  { key: "dir", label: "line.dir", kind: "dir", width: "8rem" },
  { key: "qty", label: "line.quantity", kind: "qty", width: "minmax(10rem, 1.2fr)", required: true },
  { key: "bags", label: "line.bags", kind: "bags", width: "minmax(4.5rem, 0.5fr)" },
  { key: "class", label: "line.class", kind: "class", width: "7.5rem" },
  { key: "folio", label: "line.ledgerFolio", kind: "folio", width: "minmax(6rem, 0.7fr)" },
  { key: "purpose", label: "line.purpose", kind: "text", width: "minmax(6rem, 2fr)" },
];

/**
 * F5 New Stock Issue Slip: items used (feed is an item like any other); summary sheet before saving.
 * Each line issues (stock down) unless its toggle is set to "+ Add" (stock up).
 */
export function SisForm() {
  return (
    <SlipForm slipType="SIS" build={buildSis} save={api.saveSIS} withSummary>
      <SlipHeader type="SIS" />
      <SlipLines cols={cols} showStock rules={{ maxStock: true }} />
    </SlipForm>
  );
}

function buildSis({ lines }: SlipFormData, base: BaseInput): BuiltInput {
  const filled = lines.filter(([, r]) => !isBlank(r, ["item", "qty", "bags", "class", "folio", "purpose"]));
  return {
    input: {
      ...base,
      lines: filled.map(([, r]) => ({
        itemId: r.item ?? "",
        qty: num(r.qty),
        bags: num(r.bags),
        itemClass: opt(r.class),
        ledgerFolio: opt(r.folio),
        purpose: opt(r.purpose),
        ...(r.dir === "in" ? { addToStock: true as const } : {}),
      })),
    },
    lineRows: filled.map(([row]) => row),
  };
}
