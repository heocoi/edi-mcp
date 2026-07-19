export interface EdiSegment {
  tag: string;
  /** elements[i] = components of element i+1 (element 0 is the tag) */
  elements: string[][];
}

export interface EdiTransaction {
  /** X12: transaction set id (850, 810...). EDIFACT: message type (ORDERS, INVOIC...) */
  type: string;
  controlNumber: string;
  segments: EdiSegment[];
}

export interface EdiGroup {
  /** X12 functional group id (PO, IN, FA...). EDIFACT has no functional group by default. */
  functionalId: string;
  controlNumber: string;
  sender: string;
  receiver: string;
  transactions: EdiTransaction[];
}

export interface ParsedEdi {
  standard: "X12" | "EDIFACT";
  delimiters: {
    element: string;
    component: string;
    segment: string;
    release?: string;
  };
  sender: string;
  receiver: string;
  interchangeControlNumber: string;
  date: string;
  groups: EdiGroup[];
  warnings: string[];
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/** element accessor: el(seg, 3) = simple value of element 3, "" if absent */
export function el(seg: EdiSegment, n: number): string {
  return seg.elements[n - 1]?.[0] ?? "";
}

export function comp(seg: EdiSegment, n: number, c: number): string {
  return seg.elements[n - 1]?.[c - 1] ?? "";
}
