"use client";

import { Bi } from "@/components/layout/bi";
import type { SlipHeaderEdit } from "@/lib/api/types";
import { tInline, type MsgId } from "@/lib/i18n";
import type { Slip } from "@/types/domain";

/** T11: the header fields the Admin may change on Correct, per slip type (a transfer's farms never change). */
type Key = keyof SlipHeaderEdit;
export type HeaderValues = Partial<Record<Key, string>>;

type FieldDef = { key: Key; label: MsgId; kind?: "date" | "time" | "select"; options?: [string, MsgId][]; wide?: boolean };

function fieldsOf(slip: Slip): FieldDef[] {
  const base: FieldDef[] = [
    { key: "paperNo", label: "slip.no" },
    { key: "date", label: `slip.date${slip.type}`, kind: "date" },
    { key: "time", label: "slip.time", kind: "time" },
  ];
  const remarks: FieldDef = { key: "remarks", label: "slip.remarks", wide: true };
  if (slip.type === "IGP") {
    const party: FieldDef[] =
      slip.transferId || slip.source.kind === "farm"
        ? []
        : [
            { key: "sourceKind", label: "detail.source", kind: "select", options: [["supplier", "igp.supplier"], ["other", "igp.other"]] },
            { key: "ms", label: "detail.ms" },
          ];
    return [
      ...base,
      ...party,
      { key: "biltyNo", label: "igp.biltyNo" },
      { key: "truckNo", label: "igp.truckNo" },
      { key: "driverName", label: "igp.driverName" },
      { key: "demandNo", label: "igp.demandNo" },
      { key: "challanNo", label: "igp.challanNo" },
      { key: "challanDate", label: "igp.challanDate", kind: "date" },
      remarks,
    ];
  }
  if (slip.type === "OGP") {
    const party: FieldDef[] =
      slip.to.kind === "outside"
        ? [
            { key: "ms", label: "detail.ms" },
            { key: "reason", label: "ogp.reason", kind: "select", options: [["repair", "ogp.repair"], ["return", "ogp.return"], ["other", "ogp.otherReason"]] },
          ]
        : [];
    return [...base, ...party, { key: "driverName", label: "igp.driverName" }, { key: "vehicleNo", label: "ogp.vehicleNo" }, remarks];
  }
  return slip.type === "DR" ? [...base, remarks] : base;
}

export function headerStart(slip: Slip): HeaderValues {
  const s = slip as unknown as Record<string, unknown>;
  const vals: HeaderValues = {};
  for (const f of fieldsOf(slip)) vals[f.key] = String(s[f.key] ?? "");
  if (slip.type === "IGP") Object.assign(vals, { sourceKind: slip.source.kind, ms: slip.source.ms ?? "" });
  if (slip.type === "OGP" && slip.to.kind === "outside") Object.assign(vals, { ms: slip.to.ms ?? "", reason: slip.to.reason ?? "" });
  for (const k of Object.keys(vals) as Key[]) if (!fieldsOf(slip).some((f) => f.key === k)) delete vals[k];
  return vals;
}

/** Only what changed goes to the server. */
export function headerEdit(slip: Slip, vals: HeaderValues): SlipHeaderEdit {
  const start = headerStart(slip);
  const edit: Record<string, string> = {};
  for (const k of Object.keys(vals) as Key[]) if (vals[k] !== start[k]) edit[k] = vals[k] ?? "";
  return edit as SlipHeaderEdit;
}

/** "Slip details": every header field in a compact grid; a changed box turns green. */
export function HeaderFields({ slip, values, onChange }: { slip: Slip; values: HeaderValues; onChange: (v: HeaderValues) => void }) {
  const start = headerStart(slip);
  return (
    <fieldset className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
      <legend className="mb-1 text-sm font-semibold">
        <Bi id="detail.slipDetails" inline />
      </legend>
      {fieldsOf(slip).map((f) => {
        const value = values[f.key] ?? "";
        const changed = value !== start[f.key];
        const set = (v: string) => onChange({ ...values, [f.key]: v });
        const cls = `input min-h-10 ${changed ? "border-primary bg-primary-soft" : ""}`;
        return (
          <label key={f.key} className={`flex flex-col gap-0.5 text-xs font-medium text-muted ${f.wide ? "col-span-2 sm:col-span-4" : ""}`}>
            <Bi id={f.label} inline />
            {f.kind === "select" ? (
              <select className={cls} value={value} onChange={(e) => set(e.target.value)}>
                {f.options!.map(([v, label]) => (
                  <option key={v} value={v}>
                    {tInline(label)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={f.kind ?? "text"}
                dir={f.kind ? undefined : "auto"}
                autoComplete="off"
                className={`${cls} ${f.kind ? "num" : ""}`}
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            )}
          </label>
        );
      })}
    </fieldset>
  );
}
