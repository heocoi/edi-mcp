#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { parseAny, validateAny } from "./detect.js";
import { summarize } from "./summarize.js";
import { generate997 } from "./ack997.js";

const server = new McpServer({ name: "edi-mcp", version: "0.1.0" });

const contentArg = z
  .string()
  .min(1)
  .describe(
    "Raw EDI document text: an X12 interchange (ISA...IEA) or EDIFACT interchange (UNA/UNB...UNZ)",
  );

function ok(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function fail(e: unknown) {
  return {
    content: [
      { type: "text" as const, text: `Error: ${(e as Error).message}` },
    ],
    isError: true,
  };
}

server.registerTool(
  "parse_edi",
  {
    title: "Parse EDI to JSON",
    description:
      "Parse a raw X12 or EDIFACT document (auto-detected) into structured JSON: envelope metadata, functional groups, transactions and their segments. Use this when you need to read individual fields.",
    inputSchema: { content: contentArg },
  },
  async ({ content }) => {
    try {
      return ok(JSON.stringify(parseAny(content), null, 2));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "validate_edi",
  {
    title: "Validate EDI envelopes",
    description:
      "Check structural integrity of an X12 or EDIFACT document: control number agreement (ISA/IEA, GS/GE, ST/SE, UNB/UNZ, UNH/UNT) and declared segment/transaction counts. Returns errors and warnings.",
    inputSchema: { content: contentArg },
  },
  async ({ content }) => {
    try {
      return ok(JSON.stringify(validateAny(content), null, 2));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "summarize_edi",
  {
    title: "Summarize EDI in plain language",
    description:
      "Produce a human-readable business summary of an EDI document. Understands X12 850/810/856/997 and EDIFACT ORDERS/INVOIC in detail; other transaction types get a segment inventory.",
    inputSchema: { content: contentArg },
  },
  async ({ content }) => {
    try {
      return ok(summarize(parseAny(content)));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "generate_997_ack",
  {
    title: "Generate 997 Functional Acknowledgment",
    description:
      "Build an X12 997 Functional Acknowledgment answering the given X12 interchange (sender/receiver swapped, one AK2/AK5 pair per transaction). The ack status follows envelope validation: clean file → A, structural errors → R.",
    inputSchema: {
      content: contentArg,
      ack_control_number: z
        .string()
        .regex(/^\d{1,9}$/)
        .optional()
        .describe(
          "Interchange control number to stamp on the acknowledgment (default 1001)",
        ),
    },
  },
  async ({ content, ack_control_number }) => {
    try {
      return ok(generate997(content, ack_control_number ?? "1001"));
    } catch (e) {
      return fail(e);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
