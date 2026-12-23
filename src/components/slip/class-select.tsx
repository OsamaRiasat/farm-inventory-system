import type { SelectHTMLAttributes } from "react";
import { Bi } from "@/components/layout/bi";
import { t, tInline, type MsgId } from "@/lib/i18n";
import { ITEM_CLASSES, type ItemClass } from "@/types/domain";

/** Class of an item (T16): Permanent / Discarded / Temporary, or none. `empty` names the blank choice in filters ("All classes"). */
export function ClassSelect({
  value,
  onChange,
  empty,
  className = "input bg-surface px-2",
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange"> & {
  value: string;
  onChange: (value: ItemClass | "") => void;
  empty?: MsgId;
}) {
  return (
    <select {...rest} data-class-select className={className} value={value} onChange={(e) => onChange(e.target.value as ItemClass | "")}>
      <option value="">{empty ? tInline(empty) : "—"}</option>
      {ITEM_CLASSES.map((c) => (
        <option key={c} value={c}>
          {tInline(`class.${c}`)}
        </option>
      ))}
    </select>
  );
}

/** "Permanent مستقل, Temporary عارضی" */
export function ClassNames({ classes }: { classes: ItemClass[] }) {
  return classes.map((c, i) => (
    <span key={c} className="whitespace-nowrap">
      {i > 0 && ", "}
      <Bi id={`class.${c}`} inline />
    </span>
  ));
}

/** English names for Excel. */
export const classNamesEn = (classes: ItemClass[]) => classes.map((c) => t(`class.${c}`).en).join(", ");
