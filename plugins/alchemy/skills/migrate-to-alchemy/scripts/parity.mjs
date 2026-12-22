#!/usr/bin/env node
// Parity check: send the same JSON-RPC requests to your current provider and to
// Alchemy, then compare the answers. Read-only. No dependencies (Node 18+).
//
//   OLD_RPC_URL=... NEW_RPC_URL=... node parity.mjs --family evm --address 0x...
//   OLD_RPC_URL=... NEW_RPC_URL=... node parity.mjs --family solana --address <pubkey>
//   OLD_RPC_URL=... NEW_RPC_URL=... node parity.mjs --checks checks.json
//
// Endpoint URLs and headers carry secrets, so they are read from the environment
// and never printed. If a provider takes its key in a header instead of the URL,
// set OLD_RPC_HEADERS or NEW_RPC_HEADERS to a JSON object, for example
//   OLD_RPC_HEADERS='{"x-token":"..."}'
//   NEW_RPC_HEADERS='{"Authorization":"Bearer ..."}'
//
// A checks file is a JSON array of
//   { "name": "...", "method": "...", "params": [...],
//     "newMethod": "...", "newParams": [...], "compare": "exact" | "shape" }
// newMethod and newParams are optional: use them when the Alchemy method has a
// different name or body (for example getAssetBatch -> getAssetBatch_v2).
// "exact" compares values on the fields both sides return and lists fields only
// one side returns. "shape" compares only the JSON structure, for methods whose
// values legitimately differ between nodes.
//
// Verdicts: PASS, DIFF (values differ), MOVED (Solana values differ but the two
// answers came from different slots, so re-run or pick a quieter account),
// ERROR (one side failed), BOTH-ERR (both failed, usually an unsupported method
// or a bad request). DIFF and ERROR make the script exit 1.

import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const addresses = args.flatMap((a, i) => (a === "--address" ? [args[i + 1]] : []));

const OLD = process.env.OLD_RPC_URL;
const NEW = process.env.NEW_RPC_URL;
if (!OLD || !NEW) {
  console.error("Set OLD_RPC_URL (current provider) and NEW_RPC_URL (Alchemy) in the environment.");
  process.exit(2);
}
function headersFrom(name) {
  const raw = process.env[name];
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    console.error(`${name} must be a JSON object.`);
    process.exit(2);
  }
}
const OLD_HEADERS = headersFrom("OLD_RPC_HEADERS");
const NEW_HEADERS = headersFrom("NEW_RPC_HEADERS");

// Never let a URL or header value reach the output, even inside an error message.
const SECRETS = [OLD, NEW, ...Object.values(OLD_HEADERS), ...Object.values(NEW_HEADERS)]
  .map(String)
  .filter((s) => s.length >= 6);
const redact = (s) => SECRETS.reduce((out, secret) => out.split(secret).join("<redacted>"), String(s));

const family = flag("family");
const checksFile = flag("checks");
if (!family && !checksFile) {
  console.error("Pass --family evm|solana, or --checks <file.json>.");
  process.exit(2);
}

let id = 0;
async function rpc(url, headers, method, params = []) {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      signal: AbortSignal.timeout(20000),
    });
    const ms = Math.round(performance.now() - started);
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { ms, error: `HTTP ${res.status}, non-JSON body` };
    }
    if (body.error) return { ms, error: redact(body.error.message ?? JSON.stringify(body.error)) };
    return { ms, result: body.result };
  } catch (e) {
    return { ms: Math.round(performance.now() - started), error: e.name === "TimeoutError" ? "timeout" : redact(e.message) };
  }
}

function shape(v) {
  if (Array.isArray(v)) return v.length ? [shape(v[0])] : [];
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  }
  return typeof v;
}

// Compare values on shared keys only, and collect the paths of keys that one side lacks.
function diff(a, b, path = "", onlyOld = new Set(), onlyNew = new Set()) {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return { equal: false, onlyOld, onlyNew };
    let equal = true;
    a.forEach((x, i) => {
      if (!diff(x, b[i], `${path}[]`, onlyOld, onlyNew).equal) equal = false;
    });
    return { equal, onlyOld, onlyNew };
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    let equal = true;
    for (const k of Object.keys(a)) if (!(k in b)) onlyOld.add(`${path}.${k}`.replace(/^\./, ""));
    for (const k of Object.keys(b)) if (!(k in a)) onlyNew.add(`${path}.${k}`.replace(/^\./, ""));
    for (const k of Object.keys(a)) {
      if (k in b && !diff(a[k], b[k], `${path}.${k}`, onlyOld, onlyNew).equal) equal = false;
    }
    return { equal, onlyOld, onlyNew };
  }
  return { equal: JSON.stringify(a) === JSON.stringify(b), onlyOld, onlyNew };
}

// Solana wraps many results as { context: { slot }, value }. The slot always
// differs between two nodes, so compare the value and report the slot gap.
const isWrapped = (r) => r && typeof r === "object" && "context" in r && "value" in r;

const rows = [];
function record(name, verdict, detail, a, b) {
  rows.push({ check: name, verdict, detail, oldMs: a?.ms ?? "-", newMs: b?.ms ?? "-" });
}

async function both(method, params, newMethod = method, newParams = params) {
  return Promise.all([rpc(OLD, OLD_HEADERS, method, params), rpc(NEW, NEW_HEADERS, newMethod, newParams)]);
}

async function compare(name, method, params, { mode = "exact", newMethod, newParams } = {}) {
  const [a, b] = await both(method, params, newMethod ?? method, newParams ?? params);
  if (a.error || b.error) {
    record(name, a.error && b.error ? "BOTH-ERR" : "ERROR", `old: ${a.error ?? "ok"} | new: ${b.error ?? "ok"}`, a, b);
    return [a, b];
  }
  let ra = a.result;
  let rb = b.result;
  let slotGap = 0;
  if (isWrapped(ra) && isWrapped(rb)) {
    slotGap = (ra.context?.slot ?? 0) - (rb.context?.slot ?? 0);
    ra = ra.value;
    rb = rb.value;
  }
  const d = mode === "shape" ? diff(shape(ra), shape(rb)) : diff(ra, rb);
  const notes = [];
  if (d.onlyOld.size) notes.push(`old-only fields: ${[...d.onlyOld].slice(0, 4).join(", ")}`);
  if (d.onlyNew.size) notes.push(`new-only fields: ${[...d.onlyNew].slice(0, 4).join(", ")}`);
  let verdict = "PASS";
  if (mode === "shape") {
    if (!d.equal || d.onlyOld.size || d.onlyNew.size) verdict = "DIFF";
    if (!d.equal) notes.unshift("field types differ");
  } else if (!d.equal) {
    verdict = slotGap ? "MOVED" : "DIFF";
    notes.unshift(slotGap ? `values differ; answers are ${slotGap} slots apart` : "values differ");
  }
  record(name, verdict, notes.join("; "), a, b);
  return [a, b];
}

async function evmChecks() {
  await compare("eth_chainId", "eth_chainId", []);
  const [a, b] = await both("eth_blockNumber", []);
  if (a.error || b.error) {
    record("eth_blockNumber", "ERROR", `old: ${a.error ?? "ok"} | new: ${b.error ?? "ok"}`, a, b);
    return;
  }
  const lag = Number(BigInt(a.result) - BigInt(b.result));
  record("eth_blockNumber (head)", Math.abs(lag) <= 3 ? "PASS" : "DIFF", `old minus new = ${lag} blocks`, a, b);
  // Compare a settled block both sides have, so head lag can't cause a false diff.
  const settledN = (BigInt(a.result) < BigInt(b.result) ? BigInt(a.result) : BigInt(b.result)) - 20n;
  const settled = "0x" + settledN.toString(16);
  const [blkA] = await compare(`eth_getBlockByNumber(${settledN})`, "eth_getBlockByNumber", [settled, false]);
  await compare("eth_getLogs (one settled block)", "eth_getLogs", [{ fromBlock: settled, toBlock: settled }]);
  const firstTx = blkA?.result?.transactions?.[0];
  if (firstTx) await compare("eth_getTransactionReceipt (first tx)", "eth_getTransactionReceipt", [firstTx]);
  for (const addr of addresses) {
    await compare(`eth_getBalance ${addr.slice(0, 8)}… @settled`, "eth_getBalance", [addr, settled]);
    await compare(`eth_getTransactionCount ${addr.slice(0, 8)}… @settled`, "eth_getTransactionCount", [addr, settled]);
  }
}

async function solanaChecks() {
  await compare("getGenesisHash", "getGenesisHash", []);
  const [a, b] = await both("getSlot", [{ commitment: "finalized" }]);
  if (a.error || b.error) {
    record("getSlot", "ERROR", `old: ${a.error ?? "ok"} | new: ${b.error ?? "ok"}`, a, b);
    return;
  }
  record("getSlot (finalized)", Math.abs(a.result - b.result) <= 150 ? "PASS" : "DIFF", `old minus new = ${a.result - b.result} slots`, a, b);
  // Walk back from a settled slot until both sides return a block (skipped slots return errors).
  let slot = Math.min(a.result, b.result) - 64;
  const opts = { encoding: "json", transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: 0 };
  let found = false;
  for (let tries = 0; tries < 8; tries++, slot--) {
    const [x, y] = await both("getBlock", [slot, opts]);
    if (x.error || y.error) continue;
    const ok = x.result.blockhash === y.result.blockhash && JSON.stringify(x.result.signatures) === JSON.stringify(y.result.signatures);
    record(`getBlock(${slot}) blockhash and signatures`, ok ? "PASS" : "DIFF", ok ? "" : "block contents differ", x, y);
    found = true;
    break;
  }
  if (!found) record("getBlock (recent settled slot)", "ERROR", "no slot in the last 8 returned a block on both sides", null, null);
  for (const addr of addresses) {
    await compare(`getBalance ${addr.slice(0, 6)}…`, "getBalance", [addr, { commitment: "finalized" }]);
    await compare(`getAccountInfo ${addr.slice(0, 6)}…`, "getAccountInfo", [addr, { encoding: "base64", commitment: "finalized" }]);
    // Signature history is the call most likely to differ between providers on busy addresses.
    const [x, y] = await both("getSignaturesForAddress", [addr, { limit: 25, commitment: "finalized" }]);
    if (x.error || y.error) {
      record(`getSignaturesForAddress ${addr.slice(0, 6)}…`, "ERROR", `old: ${x.error ?? "ok"} | new: ${y.error ?? "ok"}`, x, y);
      continue;
    }
    const sb = new Set(y.result.map((s) => s.signature));
    // Compare only the overlap window, since the two nodes may sit a few slots apart.
    const floor = Math.max(Math.min(...x.result.map((s) => s.slot)), Math.min(...y.result.map((s) => s.slot)));
    const missing = x.result.filter((r) => r.slot >= floor && !sb.has(r.signature)).length;
    const empty = x.result.length > 0 && y.result.length === 0;
    record(
      `getSignaturesForAddress ${addr.slice(0, 6)}…`,
      empty || missing ? "DIFF" : "PASS",
      empty ? `old returned ${x.result.length}, new returned none` : `old ${x.result.length} / new ${y.result.length}; ${missing} in overlap missing on new`,
      x,
      y,
    );
  }
}

async function customChecks(file) {
  const checks = JSON.parse(readFileSync(file, "utf8"));
  for (const c of checks) {
    await compare(c.name ?? (c.newMethod ? `${c.method} -> ${c.newMethod}` : c.method), c.method, c.params ?? [], {
      mode: c.compare ?? "exact",
      newMethod: c.newMethod,
      newParams: c.newParams,
    });
  }
}

if (family === "evm") await evmChecks();
else if (family === "solana") await solanaChecks();
else if (family) {
  console.error("--family must be evm or solana.");
  process.exit(2);
}
if (checksFile) await customChecks(checksFile);

const w = Math.max(...rows.map((r) => r.check.length), 10);
console.log(`${"check".padEnd(w)}  verdict   old ms  new ms  detail`);
for (const r of rows) {
  console.log(`${r.check.padEnd(w)}  ${r.verdict.padEnd(8)}  ${String(r.oldMs).padStart(6)}  ${String(r.newMs).padStart(6)}  ${r.detail}`);
}
console.log("\nLatency is one sample per call from this machine. It is not a benchmark.");
const bad = rows.filter((r) => r.verdict === "DIFF" || r.verdict === "ERROR").length;
process.exit(bad ? 1 : 0);
