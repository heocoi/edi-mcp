import { ParsedEdi, ValidationResult } from "./types.js";
import { parseX12, validateX12 } from "./x12.js";
import { parseEdifact, validateEdifact } from "./edifact.js";

export function detectStandard(raw: string): "X12" | "EDIFACT" {
  const clean = raw.replace(/^﻿/, "").trimStart();
  if (clean.startsWith("ISA")) return "X12";
  if (clean.startsWith("UNA") || clean.startsWith("UNB")) return "EDIFACT";
  throw new Error(
    "Unrecognized EDI content: expected an X12 interchange (starts with ISA) or an EDIFACT interchange (starts with UNA/UNB)",
  );
}

export function parseAny(raw: string): ParsedEdi {
  return detectStandard(raw) === "X12" ? parseX12(raw) : parseEdifact(raw);
}

export function validateAny(raw: string): ValidationResult {
  return detectStandard(raw) === "X12"
    ? validateX12(raw)
    : validateEdifact(raw);
}
