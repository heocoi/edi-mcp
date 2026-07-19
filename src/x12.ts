import {
  EdiSegment,
  ParsedEdi,
  EdiGroup,
  EdiTransaction,
  ValidationResult,
  el,
} from "./types.js";

/**
 * X12 delimiters are declared by position inside the ISA segment itself:
 * the element separator is the 4th character, the component separator is
 * element ISA16, and the segment terminator is whatever follows ISA16.
 * We walk the ISA segment instead of assuming the fixed 106-char width,
 * which keeps slightly malformed real-world files parseable.
 */
export function detectX12Delimiters(raw: string): {
  element: string;
  component: string;
  segment: string;
} {
  const elementSep = raw[3];
  let pos = 3;
  let seps = 1;
  while (seps < 16 && pos < raw.length - 1) {
    pos++;
    if (raw[pos] === elementSep) seps++;
  }
  const component = raw[pos + 1];
  const segment = raw[pos + 2];
  if (!component || !segment) {
    throw new Error(
      "Malformed ISA segment: could not locate component separator / segment terminator",
    );
  }
  return { element: elementSep, component, segment };
}

export function tokenizeX12(raw: string): {
  segments: EdiSegment[];
  delimiters: ReturnType<typeof detectX12Delimiters>;
} {
  const clean = raw.replace(/^﻿/, "").trimStart();
  if (!clean.startsWith("ISA"))
    throw new Error("Not an X12 interchange: missing ISA header");
  const delimiters = detectX12Delimiters(clean);
  const segments: EdiSegment[] = [];
  for (const rawSeg of clean.split(delimiters.segment)) {
    const body = rawSeg.replace(/[\r\n]/g, "");
    if (!body) continue;
    const parts = body.split(delimiters.element);
    const tag = parts[0].trim();
    if (!tag) continue;
    segments.push({
      tag,
      elements: parts.slice(1).map((p) => p.split(delimiters.component)),
    });
  }
  return { segments, delimiters };
}

export function parseX12(raw: string): ParsedEdi {
  const { segments, delimiters } = tokenizeX12(raw);
  const warnings: string[] = [];
  const isa = segments[0];
  if (isa.tag !== "ISA") throw new Error("First segment is not ISA");

  const groups: EdiGroup[] = [];
  let currentGroup: EdiGroup | null = null;
  let currentTx: EdiTransaction | null = null;

  for (const seg of segments) {
    switch (seg.tag) {
      case "ISA":
      case "IEA":
        break;
      case "GS":
        currentGroup = {
          functionalId: el(seg, 1),
          sender: el(seg, 2),
          receiver: el(seg, 3),
          controlNumber: el(seg, 6),
          transactions: [],
        };
        groups.push(currentGroup);
        break;
      case "GE":
        currentGroup = null;
        break;
      case "ST":
        currentTx = {
          type: el(seg, 1),
          controlNumber: el(seg, 2),
          segments: [seg],
        };
        if (!currentGroup) {
          warnings.push(
            `ST ${el(seg, 2)} appears outside a GS/GE functional group`,
          );
          currentGroup = {
            functionalId: "",
            sender: "",
            receiver: "",
            controlNumber: "",
            transactions: [],
          };
          groups.push(currentGroup);
        }
        currentGroup.transactions.push(currentTx);
        break;
      case "SE":
        if (currentTx) currentTx.segments.push(seg);
        currentTx = null;
        break;
      default:
        if (currentTx) currentTx.segments.push(seg);
        else
          warnings.push(
            `Segment ${seg.tag} outside any ST/SE transaction was ignored`,
          );
    }
  }

  return {
    standard: "X12",
    delimiters,
    sender: el(isa, 6).trim(),
    receiver: el(isa, 8).trim(),
    interchangeControlNumber: el(isa, 13),
    date: el(isa, 9),
    groups,
    warnings,
  };
}

export function validateX12(raw: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let segments: EdiSegment[];
  try {
    segments = tokenizeX12(raw).segments;
  } catch (e) {
    return { valid: false, errors: [(e as Error).message], warnings };
  }

  const isa = segments[0];
  const iea = segments.findLast((s) => s.tag === "IEA");
  if (!iea) errors.push("Missing IEA interchange trailer");

  // ISA13 / IEA02 control number match
  if (iea && el(isa, 13) !== el(iea, 2)) {
    errors.push(
      `Interchange control number mismatch: ISA13=${el(isa, 13)} vs IEA02=${el(iea, 2)}`,
    );
  }

  // IEA01 = number of functional groups
  const gsCount = segments.filter((s) => s.tag === "GS").length;
  if (iea && Number(el(iea, 1)) !== gsCount) {
    errors.push(
      `IEA01 says ${el(iea, 1)} group(s) but interchange contains ${gsCount}`,
    );
  }

  // per-group and per-transaction checks
  let stCountInGroup = 0;
  let currentGs: EdiSegment | null = null;
  let stSeg: EdiSegment | null = null;
  let segCount = 0;
  for (const seg of segments) {
    if (seg.tag === "GS") {
      currentGs = seg;
      stCountInGroup = 0;
    } else if (seg.tag === "ST") {
      stSeg = seg;
      segCount = 1;
      stCountInGroup++;
    } else if (stSeg) {
      segCount++;
      if (seg.tag === "SE") {
        if (Number(el(seg, 1)) !== segCount) {
          errors.push(
            `SE01 says ${el(seg, 1)} segments but transaction ${el(stSeg, 2)} contains ${segCount}`,
          );
        }
        if (el(seg, 2) !== el(stSeg, 2)) {
          errors.push(
            `Transaction control number mismatch: ST02=${el(stSeg, 2)} vs SE02=${el(seg, 2)}`,
          );
        }
        stSeg = null;
      }
    }
    if (seg.tag === "GE" && currentGs) {
      if (Number(el(seg, 1)) !== stCountInGroup) {
        errors.push(
          `GE01 says ${el(seg, 1)} transaction(s) but group ${el(currentGs, 6)} contains ${stCountInGroup}`,
        );
      }
      if (el(seg, 2) !== el(currentGs, 6)) {
        errors.push(
          `Group control number mismatch: GS06=${el(currentGs, 6)} vs GE02=${el(seg, 2)}`,
        );
      }
      currentGs = null;
    }
  }
  if (stSeg) errors.push(`Transaction ${el(stSeg, 2)} has no SE trailer`);

  return { valid: errors.length === 0, errors, warnings };
}
