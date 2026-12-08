import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPT = new URL("../console/sugiere-stop.ts", import.meta.url).pathname;
const run = (input: string) =>
  execFileSync("node", [SCRIPT], { input, encoding: "utf8", env: { ...process.env, SUGIERE_URL: "http://127.0.0.1:1" }, timeout: 30_000 });

test("sin transcript, salida vacía y cero", () => {
  assert.equal(run(JSON.stringify({ session_id: "x" })), "");
});

test("transcript sin modelo real, salida vacía", () => {
  const t = join(mkdtempSync(join(tmpdir(), "sugiere-")), "t.jsonl");
  writeFileSync(t, JSON.stringify({ message: { role: "user", content: "hola" } }) + "\n");
  assert.equal(run(JSON.stringify({ session_id: "x", transcript_path: t })), "");
});

test("servicio inalcanzable: silencio, no error", () => {
  const t = join(mkdtempSync(join(tmpdir(), "sugiere-")), "t.jsonl");
  writeFileSync(
    t,
    [
      JSON.stringify({ message: { role: "user", content: "hola" } }),
      JSON.stringify({ message: { role: "assistant", model: "claude-test", content: [{ type: "text", text: "va" }] } }),
    ].join("\n") + "\n",
  );
  assert.equal(run(JSON.stringify({ session_id: "x", transcript_path: t })), "");
});

// El Stop de una mesa, un run de automatización o un worker de Orca no llama al servicio; el de un chat sí, y
// `/sugiere` (sin hook_event_name) también en una mesa.
test("el Stop de una sesión sin persona no llama a sugiere; el chat y /sugiere sí", async () => {
  const { createServer } = await import("node:http");
  const { execFile } = await import("node:child_process");
  let llamadas = 0;
  const server = createServer((_req, res) => {
    llamadas++;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ sugerencia: "sigue" }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const t = join(mkdtempSync(join(tmpdir(), "sugiere-")), "t.jsonl");
  writeFileSync(
    t,
    [
      JSON.stringify({ type: "user", message: { role: "user", content: "hola" } }),
      JSON.stringify({ message: { role: "assistant", model: "claude-test", content: [{ type: "text", text: "va" }] } }),
    ].join("\n") + "\n",
  );
  const base: NodeJS.ProcessEnv = { ...process.env, SUGIERE_URL: `http://127.0.0.1:${port}` };
  for (const k of ["ORCA_BOT_TOOLS_TOKEN", "COMPANY_BOT", "ORCA_TERMINAL_HANDLE"]) delete base[k];
  const correr = (env: NodeJS.ProcessEnv, evento?: string) =>
    new Promise<string>((ok, mal) => {
      const hijo = execFile("node", [SCRIPT], { env, encoding: "utf8", timeout: 30_000 }, (e, out) => (e ? mal(e) : ok(out)));
      hijo.stdin!.end(JSON.stringify({ session_id: "x", transcript_path: t, ...(evento ? { hook_event_name: evento } : {}) }));
    });
  try {
    for (const k of ["ORCA_BOT_TOOLS_TOKEN", "COMPANY_BOT", "ORCA_TERMINAL_HANDLE"]) {
      assert.equal(await correr({ ...base, [k]: "1" }, "Stop"), "", k);
    }
    assert.equal(llamadas, 0);
    assert.match(await correr(base, "Stop"), /Sugerencia: sigue/);
    assert.match(await correr({ ...base, COMPANY_BOT: "cto" }), /Sugerencia: sigue/);
    assert.equal(llamadas, 2);
  } finally {
    server.close();
  }
});
