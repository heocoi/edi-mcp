import { ParsedEdi, EdiTransaction, el, comp } from "./types.js";

/** X12 N1 / EDIFACT NAD entity qualifiers seen most often in the wild */
const PARTY: Record<string, string> = {
  BT: "Bill-to",
  BY: "Buyer",
  SE: "Seller",
  SF: "Ship-from",
  ST: "Ship-to",
  SU: "Supplier",
  VN: "Vendor",
  RE: "Remit-to",
  DE: "Delivery party",
  IV: "Invoicee",
};

function fmtDate(d: string): string {
  if (/^\d{8}$/.test(d))
    return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  if (/^\d{6}$/.test(d))
    return `20${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}`;
  return d;
}

function summarizeX12Transaction(tx: EdiTransaction): string[] {
  const lines: string[] = [];
  const segs = tx.segments;
  const find = (tag: string) => segs.find((s) => s.tag === tag);
  const all = (tag: string) => segs.filter((s) => s.tag === tag);

  switch (tx.type) {
    case "850": {
      const beg = find("BEG");
      if (beg)
        lines.push(
          `Purchase Order ${el(beg, 3)} dated ${fmtDate(el(beg, 5))} (type ${el(beg, 2)})`,
        );
      for (const n1 of all("N1")) {
        const role = PARTY[el(n1, 1)] ?? el(n1, 1);
        lines.push(`${role}: ${el(n1, 2)}`);
      }
      let total = 0;
      for (const po1 of all("PO1")) {
        const qty = el(po1, 2);
        const unit = el(po1, 3);
        const price = el(po1, 4);
        const ids: string[] = [];
        for (let i = 6; i < po1.elements.length; i += 2) {
          const qual = el(po1, i);
          const val = el(po1, i + 1);
          if (qual && val) ids.push(`${qual} ${val}`);
        }
        total += Number(qty) * Number(price) || 0;
        lines.push(
          `Line ${el(po1, 1)}: ${qty} ${unit} @ ${price} — ${ids.join(", ")}`,
        );
      }
      if (total > 0) lines.push(`Computed order value: ${total.toFixed(2)}`);
      const ctt = find("CTT");
      if (ctt) lines.push(`CTT declares ${el(ctt, 1)} line item(s)`);
      break;
    }
    case "810": {
      const big = find("BIG");
      if (big) {
        lines.push(
          `Invoice ${el(big, 2)} dated ${fmtDate(el(big, 1))}${el(big, 4) ? ` for PO ${el(big, 4)}` : ""}`,
        );
      }
      for (const it1 of all("IT1")) {
        lines.push(
          `Line ${el(it1, 1)}: ${el(it1, 2)} ${el(it1, 3)} @ ${el(it1, 4)}`,
        );
      }
      const tds = find("TDS");
      if (tds)
        lines.push(
          `Total invoice amount: ${(Number(el(tds, 1)) / 100).toFixed(2)} (TDS01, implied 2 decimals)`,
        );
      break;
    }
    case "856": {
      const bsn = find("BSN");
      if (bsn)
        lines.push(`Ship Notice ${el(bsn, 2)} dated ${fmtDate(el(bsn, 3))}`);
      lines.push(
        `Hierarchy: ${all("HL").length} HL level(s), ${all("LIN").length + all("SN1").length} item segment(s)`,
      );
      break;
    }
    default: {
      const counts = new Map<string, number>();
      for (const s of segs) counts.set(s.tag, (counts.get(s.tag) ?? 0) + 1);
      lines.push(
        `Segments: ${[...counts.entries()].map(([t, c]) => (c > 1 ? `${t}×${c}` : t)).join(", ")}`,
      );
    }
  }
  return lines;
}

function summarizeEdifactTransaction(tx: EdiTransaction): string[] {
  const lines: string[] = [];
  const segs = tx.segments;
  const find = (tag: string) => segs.find((s) => s.tag === tag);
  const all = (tag: string) => segs.filter((s) => s.tag === tag);

  switch (tx.type) {
    case "ORDERS":
    case "INVOIC": {
      const bgm = find("BGM");
      if (bgm) {
        const doc = tx.type === "ORDERS" ? "Purchase Order" : "Invoice";
        lines.push(
          `${doc} ${el(bgm, 2)} (BGM function ${el(bgm, 3) || "n/a"})`,
        );
      }
      const dtm = find("DTM");
      if (dtm) lines.push(`Date: ${fmtDate(comp(dtm, 1, 2))}`);
      for (const nad of all("NAD")) {
        const role = PARTY[el(nad, 1)] ?? el(nad, 1);
        lines.push(`${role}: ${comp(nad, 2, 1) || comp(nad, 4, 1)}`);
      }
      for (const lin of all("LIN")) {
        lines.push(
          `Line ${el(lin, 1)}: item ${comp(lin, 3, 1)} (${comp(lin, 3, 2)})`,
        );
      }
      for (const qty of all("QTY")) {
        lines.push(
          `Qty [${comp(qty, 1, 1)}]: ${comp(qty, 1, 2)} ${comp(qty, 1, 3)}`,
        );
      }
      for (const pri of all("PRI")) {
        lines.push(`Price [${comp(pri, 1, 1)}]: ${comp(pri, 1, 2)}`);
      }
      const moa = find("MOA");
      if (moa) lines.push(`Amount [${comp(moa, 1, 1)}]: ${comp(moa, 1, 2)}`);
      break;
    }
    default: {
      const counts = new Map<string, number>();
      for (const s of segs) counts.set(s.tag, (counts.get(s.tag) ?? 0) + 1);
      lines.push(
        `Segments: ${[...counts.entries()].map(([t, c]) => (c > 1 ? `${t}×${c}` : t)).join(", ")}`,
      );
    }
  }
  return lines;
}

const X12_NAMES: Record<string, string> = {
  "850": "Purchase Order",
  "810": "Invoice",
  "855": "PO Acknowledgment",
  "856": "Advance Ship Notice",
  "997": "Functional Acknowledgment",
  "820": "Payment Order/Remittance",
  "846": "Inventory Advice",
  "940": "Warehouse Shipping Order",
};

export function summarize(parsed: ParsedEdi): string {
  const out: string[] = [];
  out.push(
    `${parsed.standard} interchange ${parsed.interchangeControlNumber} — ${parsed.sender} → ${parsed.receiver}, dated ${fmtDate(parsed.date)}`,
  );
  for (const g of parsed.groups) {
    for (const tx of g.transactions) {
      const name = parsed.standard === "X12" ? (X12_NAMES[tx.type] ?? "") : "";
      out.push("");
      out.push(
        `## ${tx.type}${name ? ` ${name}` : ""} (control ${tx.controlNumber})`,
      );
      const lines =
        parsed.standard === "X12"
          ? summarizeX12Transaction(tx)
          : summarizeEdifactTransaction(tx);
      out.push(...lines.map((l) => `- ${l}`));
    }
  }
  if (parsed.warnings.length) {
    out.push("");
    out.push(`Warnings: ${parsed.warnings.join("; ")}`);
  }
  return out.join("\n");
}
