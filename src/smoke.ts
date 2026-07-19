/** Smoke test: parse + validate + summarize both sample files, generate a 997. Run: npm run smoke */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseAny, validateAny } from "./detect.js";
import { summarize } from "./summarize.js";
import { generate997 } from "./ack997.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;

function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✅ ${name}`);
  } catch (e) {
    failures++;
    console.error(`❌ ${name}: ${(e as Error).message}`);
  }
}

const x12 = readFileSync(
  join(root, "samples", "850-purchase-order.edi"),
  "utf8",
);
const edifact = readFileSync(
  join(root, "samples", "orders-edifact.edi"),
  "utf8",
);

check("X12 850 parses", () => {
  const p = parseAny(x12);
  if (p.standard !== "X12") throw new Error("standard != X12");
  if (p.groups[0].transactions[0].type !== "850")
    throw new Error("tx type != 850");
});

check("X12 850 validates clean", () => {
  const v = validateAny(x12);
  if (!v.valid) throw new Error(v.errors.join("; "));
});

check("X12 850 summary mentions PO number", () => {
  const s = summarize(parseAny(x12));
  if (!s.includes("PO-2026-4521"))
    throw new Error("missing PO number in summary:\n" + s);
});

check("Corrupted X12 fails validation", () => {
  const bad = x12.replace("SE*11*", "SE*99*");
  const v = validateAny(bad);
  if (v.valid) throw new Error("corrupted file passed validation");
});

check("997 generation round-trips", () => {
  const ack = generate997(x12);
  const v = validateAny(ack);
  if (!v.valid)
    throw new Error("generated 997 is invalid: " + v.errors.join("; "));
  if (!ack.includes("AK1*PO*101"))
    throw new Error("AK1 missing original group ref:\n" + ack);
});

check("EDIFACT ORDERS parses", () => {
  const p = parseAny(edifact);
  if (p.standard !== "EDIFACT") throw new Error("standard != EDIFACT");
  if (p.groups[0].transactions[0].type !== "ORDERS")
    throw new Error("tx type != ORDERS");
});

check("EDIFACT ORDERS validates clean", () => {
  const v = validateAny(edifact);
  if (!v.valid) throw new Error(v.errors.join("; "));
});

check("EDIFACT summary mentions PO number", () => {
  const s = summarize(parseAny(edifact));
  if (!s.includes("PO-2026-4521"))
    throw new Error("missing PO number in summary:\n" + s);
});

check("EDIFACT release char unescapes", () => {
  const withEscape = edifact.replace("PO-2026-4521", "PO?+2026");
  const p = parseAny(withEscape);
  const bgm = p.groups[0].transactions[0].segments.find((s) => s.tag === "BGM");
  if (!bgm || bgm.elements[1][0] !== "PO+2026") {
    throw new Error(`release char not honored: got ${bgm?.elements[1][0]}`);
  }
});

console.log(
  failures === 0
    ? "\nAll smoke tests passed."
    : `\n${failures} smoke test(s) FAILED.`,
);
process.exit(failures === 0 ? 0 : 1);
