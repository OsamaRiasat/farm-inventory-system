import type { MsgId } from "@/lib/i18n";
import type { DrCounts, ItemClass, Movement, OGP, IGP, Slip, SlipStatus, SlipType, Transfer, Unit } from "@/types/domain";

// API-only shapes (filters, results). Domain shapes live in src/types/domain.ts.

export type { IgpInput, ReceiveInput } from "@/features/igp/schema";
export type { OgpInput } from "@/features/ogp/schema";
export type { SisInput } from "@/features/sis/schema";
export type { DrInput } from "@/features/daily-report/schema";
export type { ReturnInput } from "@/features/sis/return-schema";
export type { StockCountInput } from "@/features/stock-count/schema";

export type SlipFilters = {
  farmId?: string;
  type?: SlipType;
  status?: SlipStatus;
  from?: string; // ISO date, inclusive
  to?: string; // ISO date, inclusive
  itemId?: string;
  /** Slips with a line of this class (with itemId: that item's line has this class). */
  itemClass?: ItemClass;
  /** Part of a slip number (system or paper), any case. */
  no?: string;
};

export type StockRow = { itemId: string; qty: number };

export type StockMatrix = {
  /** farmId → itemId → quantity on hand. */
  farms: Record<string, Record<string, number>>;
  /** itemId → quantity sent on an OGP and not yet received. */
  inTransit: Record<string, number>;
};

export type StockCardRow = Movement & {
  balance: number;
  /** Slip number, stock count number, or "Opening balance". */
  ref: string;
  kind: SlipType | "COUNT" | "OPENING";
  /** Set on a "Return unused" row: the SIS the items came back from (open this, not the movement's id). */
  returnOf?: string;
  /** Feed: bags on the slip's lines for this item (client #26). Not on correction rows (those move the difference). */
  bags?: number;
  /** Class on the slip's line (T16); a return shows its SIS line's class. */
  itemClass?: ItemClass;
};

export type TransferView = { transfer: Transfer; ogp: OGP; igp?: IGP };

export type FarmToday = { farmId: string; igp: number; ogp: number; sis: number; dr: number; lastSlipTime: string | null };

export type Dashboard = {
  tiles: { slipsToday: number; inTransit: number; inTransitOld: number; shortfalls: number; corrections: number; itemRequests: number };
  farmsToday: FarmToday[];
  latest: Slip[];
};

/**
 * T11: the Admin edits any field the paper slip has. Only the keys sent change; "" clears an optional text.
 * IGP source and OGP destination: only a supplier / outside party (a transfer's farms never change).
 */
export type SlipHeaderEdit = {
  paperNo?: string;
  date?: string;
  time?: string;
  remarks?: string;
  biltyNo?: string;
  truckNo?: string;
  driverName?: string;
  demandNo?: string;
  challanNo?: string;
  challanDate?: string;
  vehicleNo?: string;
  /** IGP: supplier / other. */
  sourceKind?: "supplier" | "other";
  /** IGP: received from M/s; OGP: outside party M/s. */
  ms?: string;
  /** OGP to an outside party. */
  reason?: "repair" | "return" | "other";
};

/** One line's new values. qty is always sent; the rest only when changed (T11: weight null clears it). */
export type CorrectionLine = {
  index: number;
  qty: number;
  bags?: number;
  qtyChallan?: number;
  weightKg?: number | null;
  ledgerFolio?: string;
  purpose?: string;
  /** T16: null clears it. */
  itemClass?: ItemClass | null;
};

export type CorrectionInput = {
  slipId: string;
  /** New quantity per line index: IGP → Qty Actual Received, OGP / SIS → Qty. Feed lines may also change Bags. */
  lines: CorrectionLine[];
  /** T11: header fields (No., date, time, Bilty, Truck…, Remarks). */
  header?: SlipHeaderEdit;
  /** T09: missed items added as new lines (IGP: Qty As Per Challan = Qty Received = qty). Not on a Daily Report. */
  add?: { itemId: string; qty: number; bags?: number; itemClass?: ItemClass }[];
  /** T10: line indexes taken off the slip. Not on a Daily Report, a received transfer's IGP, or an SIS with returns. */
  remove?: number[];
  /** T09: Daily Report only — the right counts; its Eggs / Hatching Eggs lines are worked out again. */
  counts?: DrCounts;
  reason: string;
  by: string;
  /** The farm's request this correction answers, if any. */
  requestId?: string;
};

/**
 * One of: a line's right quantity (lineIndex + requestedQty), a missed item (itemId + requestedQty (+ bags)),
 * a line taken off (lineIndex + remove), or Daily Report counts.
 */
export type CorrectionRequestInput = {
  slipId: string;
  lineIndex?: number;
  remove?: boolean;
  requestedQty?: number;
  itemId?: string;
  bags?: number;
  itemClass?: ItemClass;
  counts?: DrCounts;
  reason: string;
  requestedBy: string;
};

/** Farm User asks for a new item (client #30); the farm and the name come from the session. */
export type ItemRequestInput = { name: string; nameUr: string; category: string; unit: Unit };

export type ReportType =
  | "stock-on-hand"
  | "item-stock-card"
  | "consumption"
  | "feed-mortality"
  | "gate-register"
  | "transfers"
  | "out-for-repair"
  | "corrections"
  | "daily-reports";

export type ReportFilters = SlipFilters & { category?: string };

/** How a report cell (class: one or more ItemClass ids, comma-separated) is shown: a number, a date, a slip link, a type / status chip, a farm name … */
export type ReportCellKind = "text" | "qty" | "date" | "stamp" | "slip" | "type" | "status" | "action" | "farm" | "item" | "unit" | "class";

export type ReportColumn = { key: string; label: MsgId; kind: ReportCellKind };
export type ReportRow = Record<string, string | number | null>;

/** Every report is a table (+ an optional line chart), so one screen shows all eight. */
export type ReportResult = {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: ReportRow;
  /** Shown instead of rows when the report needs more filters (e.g. pick a farm and an item). */
  note?: MsgId;
  /** Feed & mortality: one line per shed, daily mortality. */
  series?: { name: string; points: { date: string; value: number }[] }[];
};
