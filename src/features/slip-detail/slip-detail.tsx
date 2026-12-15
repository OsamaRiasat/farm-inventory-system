"use client";

import Link from "next/link";
import { Ban, CircleCheck, Info, PencilLine, Printer, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Bi } from "@/components/layout/bi";
import { StatusChip } from "@/components/layout/status-chip";
import { TypeChip } from "@/components/layout/type-chip";
import { PrintFrame } from "@/components/slip/print-frame";
import { SlipBody } from "@/components/slip/slip-body";
import { LoadError, SkeletonRows } from "@/components/ui/skeleton";
import { useAudit, useCorrectionRequests, useFarms, useItemMap, useReturns, useSlip } from "@/lib/api/queries";
import { fmtStamp } from "@/lib/dates";
import { fmtQty } from "@/lib/format";
import { issuedQty } from "@/lib/slip-rules";
import { slipNo } from "@/lib/slips";
import type { MsgId, MsgValues } from "@/lib/i18n";
import { CancelDialog } from "./cancel-dialog";
import { CancelReturnDialog } from "./cancel-return";
import { FarmReturnUnused, ReturnUnusedDialog } from "./return-unused";
import { returnedByLine, ReturnsList } from "./returns-list";
import { CorrectPanel } from "./correct-panel";
import { RequestCorrectionDialog } from "./request-correction";
import { slipHref, type DetailMode } from "./util";
import { ResetOnHide } from "@/lib/on-hide";

export { slipHref, type DetailMode } from "./util";

/**
 * F7 / A3 — the slip laid out like the paper, read-only, with its history.
 * Farm: Print, Return unused (SIS), Request correction. Admin: Print, Return unused, Correct, Cancel, Cancel return.
 */
export function SlipDetail(props: DetailProps) {
  // Typed corrections, reasons and open panels start fresh when you come back to this page.
  return (
    <ResetOnHide>
      <SlipDetailView {...props} />
    </ResetOnHide>
  );
}

type DetailProps = {
  slipId: string;
  mode: DetailMode;
  /** Farm User: slips of other farms are "not found". */
  onlyFarmId?: string;
  justSaved?: boolean;
  /** Admin opened this from a correction request (A6 → Approve). */
  requestId?: string;
};

function SlipDetailView({
  slipId,
  mode,
  onlyFarmId,
  justSaved,
  requestId,
}: DetailProps) {
  const slip = useSlip(slipId);
  const farms = useFarms().data ?? [];
  const items = useItemMap();
  const farmId = slip.data?.farmId;
  const audit = useAudit({ farmId });
  const requests = useCorrectionRequests({ farmId });
  const returns = useReturns(slipId, slip.data?.type === "SIS");
  const [correcting, setCorrecting] = useState(!!requestId);
  const [notice, setNotice] = useState<{ id: MsgId; values?: MsgValues } | null>(null);

  if (slip.isError) return <LoadError onRetry={() => slip.refetch()} />;
  if (!slip.data) return <SkeletonRows rows={6} />;

  const s = slip.data;
  if (onlyFarmId && s.farmId !== onlyFarmId) {
    return (
      <p className="card p-4 text-muted">
        <Bi id="err.notFound" />
      </p>
    );
  }

  const farm = farms.find((f) => f.id === s.farmId);
  const history = (audit.data ?? []).filter((a) => a.recordId === s.id);
  const correctedBy = history.find((a) => a.action === "correct");
  // T13: edits change the slip itself; each one is listed here (who, when, why). Older slips have "-C1" versions instead.
  const edits = s.status === "saved" ? history.filter((a) => a.action === "correct") : [];
  const cancelledBy = history.find((a) => a.action === "cancel");
  const mine = (requests.data ?? []).filter((r) => r.slipId === s.id);
  const request = requestId ? mine.find((r) => r.id === requestId && r.status === "open") : undefined;
  const editable = s.status === "saved";
  // Daily Report (T09): Correct / Request correction change its counts; the eggs lines are worked out again.
  const correctable = editable;
  const sisReturns = s.type === "SIS" ? (returns.data ?? []) : [];
  const returned = s.type === "SIS" ? returnedByLine(sisReturns, s.lines.length) : undefined;
  const returnable =
    s.type === "SIS" && editable && returns.data
      ? s.lines.map((l, i) => ({ itemId: l.itemId, issued: issuedQty(l), returned: returned?.[i] ?? 0 }))
      : undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <TypeChip type={s.type} />
        <h1 className="num text-xl font-semibold">{slipNo(s)}</h1>
        {mode === "admin" && <span className="num text-sm text-muted">{s.no}</span>}
        <StatusChip status={s.status} />
        <span className="flex-1" />
        <Link href={`/print/${encodeURIComponent(s.id)}`} className="btn">
          <Printer size={18} aria-hidden />
          <Bi id="slip.print" inline />
        </Link>
        {s.type === "SIS" && returnable && mode === "farm" && (
          <FarmReturnUnused slip={s} items={items} lines={returnable} onSaved={() => setNotice({ id: "ret.saved" })} />
        )}
        {s.type === "SIS" && returnable && mode === "admin" && (
          <ReturnUnusedDialog slip={s} items={items} lines={returnable} by="Accounts Admin" onSaved={() => setNotice({ id: "ret.saved" })} />
        )}
        {mode === "farm" && correctable && <RequestCorrectionDialog slip={s} items={items} onSent={() => setNotice({ id: "detail.requestSent" })} />}
        {mode === "admin" && correctable && !correcting && (
          <button type="button" className="btn" onClick={() => setCorrecting(true)}>
            <PencilLine size={18} aria-hidden />
            <Bi id="detail.correct" inline />
          </button>
        )}
        {mode === "admin" && editable && <CancelDialog slip={s} onCancelled={() => setNotice({ id: "detail.cancelledDone" })} />}
      </div>

      {justSaved && (
        <Banner tone="ok">
          <Bi id="slip.saved" values={{ type: s.type, no: slipNo(s) }} />
        </Banner>
      )}
      {notice && (
        <Banner tone="ok">
          <Bi id={notice.id} values={notice.values} />
        </Banner>
      )}
      {s.status === "corrected" && (
        <Banner tone="info">
          <Bi
            id="detail.correctedBanner"
            values={{ date: correctedBy ? fmtStamp(correctedBy.at) : "", user: correctedBy?.user ?? "", reason: correctedBy?.reason ?? "" }}
          />
          {s.correctedBy && (
            <Link href={slipHref(mode, s.correctedBy)} className="font-semibold underline">
              <Bi id="detail.viewCorrection" values={{ no: slipNo({ no: s.correctedBy, paperNo: s.paperNo }) }} inline />
            </Link>
          )}
        </Banner>
      )}
      {edits.length > 0 && (
        <Banner tone="info">
          {edits.map((e) => (
            <span key={e.id} data-edit>
              <Bi id="detail.editedBanner" values={{ date: fmtStamp(e.at), user: e.user, reason: e.reason ?? "" }} />
            </span>
          ))}
        </Banner>
      )}
      {s.status === "cancelled" && (
        <Banner tone="danger">
          <Bi
            id="detail.cancelledBanner"
            values={{ date: cancelledBy ? fmtStamp(cancelledBy.at) : "", user: cancelledBy?.user ?? "", reason: cancelledBy?.reason ?? "" }}
          />
        </Banner>
      )}
      {s.correctionOf && (
        <Banner tone="info">
          <Bi id="detail.correctionOf" values={{ no: slipNo({ no: s.correctionOf, paperNo: s.paperNo }) }} />
          <Link href={slipHref(mode, s.correctionOf)} className="font-semibold underline">
            <Bi id="detail.openOriginal" values={{ no: slipNo({ no: s.correctionOf, paperNo: s.paperNo }) }} inline />
          </Link>
        </Banner>
      )}
      {mine.map((r) => (
        <Banner key={r.id} tone={r.status === "rejected" ? "danger" : r.status === "approved" ? "ok" : "warn"}>
          {r.status === "open" && r.kind === "qty" && (
            <Bi id="detail.requestOpen" values={{ line: (r.lineIndex ?? 0) + 1, qty: fmtQty(r.requestedQty ?? 0), reason: r.reason }} />
          )}
          {r.status === "open" && r.kind === "add" && (
            <Bi
              id="detail.requestOpenAdd"
              values={{ item: items.get(r.itemId ?? "")?.name ?? "", qty: fmtQty(r.requestedQty ?? 0), reason: r.reason }}
            />
          )}
          {r.status === "open" && r.kind === "remove" && (
            <Bi
              id="detail.requestOpenRemove"
              values={{ line: (r.lineIndex ?? 0) + 1, item: items.get(s.lines[r.lineIndex ?? 0]?.itemId ?? "")?.name ?? "", reason: r.reason }}
            />
          )}
          {r.status === "open" && r.kind === "dr" && <Bi id="detail.requestOpenDr" values={{ reason: r.reason }} />}
          {r.status === "rejected" && <Bi id="detail.requestRejected" values={{ note: r.note ?? "" }} />}
          {r.status === "approved" && <Bi id="detail.requestApproved" />}
        </Banner>
      ))}

      {mode === "admin" && correcting && correctable && (!requestId || requests.data) && (
        <CorrectPanel
          // Opened from A6: start again once the request has loaded, so it is pre-filled. Also start again when the slip
          // itself changes (T13: an edit changes this slip — its lines must match the panel's boxes, or it would crash).
          key={`${request?.id ?? "none"}:${JSON.stringify(s)}`}
          slip={s}
          items={items}
          request={request}
          onClose={() => setCorrecting(false)}
          onSaved={(no) => {
            setCorrecting(false);
            setNotice({ id: "detail.correctionSaved", values: { no } });
          }}
        />
      )}

      {farm && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <PrintFrame
            farm={farm}
            type={s.type}
            no={slipNo(s)}
            date={s.date}
            time={s.time}
            postedAt={s.postedAt}
            preparedBy={s.preparedBy}
            status={s.status}
            size="screen"
          >
            <SlipBody slip={s} items={items} farms={farms} returned={returned} />
            <ReturnsList
              returns={sisReturns}
              items={items}
              action={
                mode === "admin"
                  ? (r) => <CancelReturnDialog record={r} onCancelled={() => setNotice({ id: "ret.cancelDone" })} />
                  : undefined
              }
            />
          </PrintFrame>
        </div>
      )}
    </div>
  );
}

function Banner({ tone, children }: { tone: "ok" | "info" | "warn" | "danger"; children: ReactNode }) {
  const styles = {
    ok: ["border-primary bg-success-bg", CircleCheck, "text-primary"],
    info: ["border-sis bg-surface", Info, "text-sis"],
    warn: ["border-warning bg-warning-bg", TriangleAlert, "text-warning"],
    danger: ["border-danger bg-danger-bg", Ban, "text-danger"],
  } as const;
  const [box, Icon, iconColor] = styles[tone];
  return (
    <div role="status" className={`flex items-start gap-2 rounded-lg border p-3 ${box}`}>
      <Icon size={20} className={`mt-1 shrink-0 ${iconColor}`} aria-hidden />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}
