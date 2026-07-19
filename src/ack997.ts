import { tokenizeX12, validateX12 } from "./x12.js";
import { el } from "./types.js";

function pad(v: string, len: number): string {
  return v.slice(0, len).padEnd(len, " ");
}

function now(): { date6: string; date8: string; time4: string } {
  const d = new Date();
  const yyyy = d.getFullYear().toString();
  const mm = (d.getMonth() + 1).toString().padStart(2, "0");
  const dd = d.getDate().toString().padStart(2, "0");
  const hh = d.getHours().toString().padStart(2, "0");
  const mi = d.getMinutes().toString().padStart(2, "0");
  return {
    date6: yyyy.slice(2) + mm + dd,
    date8: yyyy + mm + dd,
    time4: hh + mi,
  };
}

/**
 * Acknowledgment policy — the one business decision in this file.
 * X12 lets a receiver acknowledge each transaction as Accepted (A),
 * Accepted-with-errors (E) or Rejected (R). Strict trading partners
 * reject anything imperfect; forgiving ones accept and sort it out
 * by phone. Default here: envelope-level errors → R, otherwise A.
 * Adjust to match your trading partner agreement.
 */
export function decideAckStatus(errors: string[]): "A" | "E" | "R" {
  return errors.length === 0 ? "A" : "R";
}

/** Build a 997 Functional Acknowledgment answering the given X12 interchange. */
export function generate997(raw: string, ackControlNumber = "1001"): string {
  const { segments, delimiters } = tokenizeX12(raw);
  const isa = segments[0];
  const gs = segments.find((s) => s.tag === "GS");
  if (!gs)
    throw new Error(
      "Interchange contains no GS functional group to acknowledge",
    );

  const validation = validateX12(raw);
  const status = decideAckStatus(validation.errors);

  const e = delimiters.element;
  const c = delimiters.component;
  const t = delimiters.segment;
  const { date6, date8, time4 } = now();

  const stSegs = segments.filter((s) => s.tag === "ST");
  const icn = ackControlNumber.padStart(9, "0");

  const out: string[] = [];
  // envelope: swap sender/receiver from the original ISA
  out.push(
    [
      "ISA",
      pad(el(isa, 1), 2),
      pad(el(isa, 2), 10),
      pad(el(isa, 3), 2),
      pad(el(isa, 4), 10),
      pad(el(isa, 7), 2),
      pad(el(isa, 8), 15),
      pad(el(isa, 5), 2),
      pad(el(isa, 6), 15),
      date6,
      time4,
      el(isa, 11) || "U",
      el(isa, 12) || "00401",
      icn,
      "0",
      el(isa, 15) || "P",
      c,
    ].join(e),
  );
  out.push(
    [
      "GS",
      "FA",
      el(gs, 3),
      el(gs, 2),
      date8,
      time4,
      ackControlNumber,
      el(gs, 7) || "X",
      el(gs, 8) || "004010",
    ].join(e),
  );
  out.push(["ST", "997", "0001"].join(e));
  out.push(["AK1", el(gs, 1), el(gs, 6)].join(e));

  let ackSegCount = 2; // ST + AK1; AK2/AK5 pairs and AK9 added below, SE itself counted at the end
  for (const st of stSegs) {
    out.push(["AK2", el(st, 1), el(st, 2)].join(e));
    out.push(["AK5", status].join(e));
    ackSegCount += 2;
  }
  const accepted = status === "R" ? 0 : stSegs.length;
  out.push(
    [
      "AK9",
      status,
      String(stSegs.length),
      String(stSegs.length),
      String(accepted),
    ].join(e),
  );
  ackSegCount += 1;
  out.push(["SE", String(ackSegCount + 1), "0001"].join(e));
  out.push(["GE", "1", ackControlNumber].join(e));
  out.push(["IEA", "1", icn].join(e));

  return out.join(t + "\n") + t;
}
