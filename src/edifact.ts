import {
  EdiSegment,
  ParsedEdi,
  EdiGroup,
  EdiTransaction,
  ValidationResult,
  el,
  comp,
} from "./types.js";

interface EdifactDelimiters {
  component: string;
  element: string;
  decimal: string;
  release: string;
  segment: string;
}

const DEFAULTS: EdifactDelimiters = {
  component: ":",
  element: "+",
  decimal: ".",
  release: "?",
  segment: "'",
};

/** UNA is optional; when present it redefines every service character: UNA:+.? ' */
export function detectEdifactDelimiters(raw: string): {
  delims: EdifactDelimiters;
  body: string;
} {
  const clean = raw.replace(/^﻿/, "").trimStart();
  if (clean.startsWith("UNA")) {
    const d = clean.slice(3, 9);
    return {
      delims: {
        component: d[0],
        element: d[1],
        decimal: d[2],
        release: d[3],
        segment: d[5],
      },
      body: clean.slice(9).trimStart(),
    };
  }
  return { delims: DEFAULTS, body: clean };
}

/**
 * Split honoring the release (escape) character, e.g. ?' is a literal apostrophe.
 * Escapes must survive the outer splits (segment, element) untouched and only be
 * resolved once, at the innermost split (component) — otherwise ?+ would already
 * lose its ? during segment splitting and the element split would see a bare +.
 */
function splitWithRelease(
  input: string,
  sep: string,
  release: string,
  unescape: boolean,
): string[] {
  const out: string[] = [];
  let buf = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === release && i + 1 < input.length) {
      buf += unescape ? input[i + 1] : ch + input[i + 1];
      i++;
    } else if (ch === sep) {
      out.push(buf);
      buf = "";
    } else {
      buf += ch;
    }
  }
  out.push(buf);
  return out;
}

export function tokenizeEdifact(raw: string): {
  segments: EdiSegment[];
  delims: EdifactDelimiters;
} {
  const { delims, body } = detectEdifactDelimiters(raw);
  const segments: EdiSegment[] = [];
  for (const rawSeg of splitWithRelease(
    body,
    delims.segment,
    delims.release,
    false,
  )) {
    const clean = rawSeg.replace(/[\r\n]/g, "").trim();
    if (!clean) continue;
    const parts = splitWithRelease(
      clean,
      delims.element,
      delims.release,
      false,
    );
    segments.push({
      tag: parts[0],
      elements: parts
        .slice(1)
        .map((p) =>
          splitWithRelease(p, delims.component, delims.release, true),
        ),
    });
  }
  return { segments, delims };
}

export function parseEdifact(raw: string): ParsedEdi {
  const { segments, delims } = tokenizeEdifact(raw);
  const warnings: string[] = [];
  const unb = segments.find((s) => s.tag === "UNB");
  if (!unb) throw new Error("Not an EDIFACT interchange: missing UNB header");

  // EDIFACT has no mandatory functional group; model the interchange as one group
  const group: EdiGroup = {
    functionalId: "",
    sender: comp(unb, 2, 1),
    receiver: comp(unb, 3, 1),
    controlNumber: el(unb, 5),
    transactions: [],
  };
  let currentTx: EdiTransaction | null = null;

  for (const seg of segments) {
    switch (seg.tag) {
      case "UNB":
      case "UNZ":
      case "UNA":
        break;
      case "UNH":
        currentTx = {
          type: comp(seg, 2, 1),
          controlNumber: el(seg, 1),
          segments: [seg],
        };
        group.transactions.push(currentTx);
        break;
      case "UNT":
        if (currentTx) currentTx.segments.push(seg);
        currentTx = null;
        break;
      default:
        if (currentTx) currentTx.segments.push(seg);
        else
          warnings.push(
            `Segment ${seg.tag} outside any UNH/UNT message was ignored`,
          );
    }
  }

  return {
    standard: "EDIFACT",
    delimiters: {
      element: delims.element,
      component: delims.component,
      segment: delims.segment,
      release: delims.release,
    },
    sender: group.sender,
    receiver: group.receiver,
    interchangeControlNumber: el(unb, 5),
    date: comp(unb, 4, 1),
    groups: [group],
    warnings,
  };
}

export function validateEdifact(raw: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let segments: EdiSegment[];
  try {
    segments = tokenizeEdifact(raw).segments;
  } catch (e) {
    return { valid: false, errors: [(e as Error).message], warnings };
  }

  const unb = segments.find((s) => s.tag === "UNB");
  const unz = segments.findLast((s) => s.tag === "UNZ");
  if (!unb) errors.push("Missing UNB interchange header");
  if (!unz) errors.push("Missing UNZ interchange trailer");

  if (unb && unz && el(unb, 5) !== el(unz, 2)) {
    errors.push(
      `Interchange control ref mismatch: UNB05=${el(unb, 5)} vs UNZ02=${el(unz, 2)}`,
    );
  }

  const unhCount = segments.filter((s) => s.tag === "UNH").length;
  if (unz && Number(el(unz, 1)) !== unhCount) {
    errors.push(
      `UNZ01 says ${el(unz, 1)} message(s) but interchange contains ${unhCount}`,
    );
  }

  let unhSeg: EdiSegment | null = null;
  let segCount = 0;
  for (const seg of segments) {
    if (seg.tag === "UNH") {
      unhSeg = seg;
      segCount = 1;
    } else if (unhSeg) {
      segCount++;
      if (seg.tag === "UNT") {
        if (Number(el(seg, 1)) !== segCount) {
          errors.push(
            `UNT01 says ${el(seg, 1)} segments but message ${el(unhSeg, 1)} contains ${segCount}`,
          );
        }
        if (el(seg, 2) !== el(unhSeg, 1)) {
          errors.push(
            `Message ref mismatch: UNH01=${el(unhSeg, 1)} vs UNT02=${el(seg, 2)}`,
          );
        }
        unhSeg = null;
      }
    }
  }
  if (unhSeg) errors.push(`Message ${el(unhSeg, 1)} has no UNT trailer`);

  return { valid: errors.length === 0, errors, warnings };
}
