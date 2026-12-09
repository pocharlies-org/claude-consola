import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const REPO = new URL("..", import.meta.url).pathname;
const hayJq = existsSync("/usr/bin/jq") || (() => {
  try {
    execFileSync("jq", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("reinstalar quita el hook Stop y el /sugiere de versiones anteriores y no toca los ajenos", { skip: !hayJq && "jq no disponible" }, () => {
  const home = mkdtempSync(join(tmpdir(), "consola-inst-"));
  mkdirSync(join(home, ".claude/commands"), { recursive: true });
  writeFileSync(join(home, ".claude/settings.json"), JSON.stringify({ hooks: { Stop: [
    { matcher: "", hooks: [{ type: "command", command: "node '/x/claude-consola/console/sugiere-stop.ts' 2>/dev/null || true" }] },
    { matcher: "", hooks: [{ type: "command", command: "otro-hook" }] },
  ] } }));
  writeFileSync(join(home, ".claude/commands/sugiere.md"), "!`node '/x/claude-consola/console/sugiere-stop.ts'`\n");
  writeFileSync(join(home, ".claude/commands/ajeno.md"), "otro comando\n");
  execFileSync("bash", [join(REPO, "install/install.sh")], { env: { ...process.env, HOME: home, NEXUS_URL: "" } });
  const stop = JSON.parse(readFileSync(join(home, ".claude/settings.json"), "utf8")).hooks.Stop
    .flatMap((h: { hooks: Array<{ command: string }> }) => h.hooks.map((c) => c.command));
  assert.deepEqual(stop, ["otro-hook"]);
  assert.equal(existsSync(join(home, ".claude/commands/sugiere.md")), false);
  assert.equal(existsSync(join(home, ".claude/commands/ajeno.md")), true);
});

test("con NEXUS_URL el TTL va en su propio hook Stop y la barra ya no la lleva", { skip: !hayJq && "jq no disponible" }, () => {
  const home = mkdtempSync(join(tmpdir(), "consola-inst-"));
  const env = { ...process.env, HOME: home, NEXUS_URL: "http://127.0.0.1:18098/api/session-routing" };
  execFileSync("bash", [join(REPO, "install/install.sh")], { env });
  execFileSync("bash", [join(REPO, "install/install.sh")], { env }); // idempotente: no duplica
  const settings = JSON.parse(readFileSync(join(home, ".claude/settings.json"), "utf8"));
  const stop = settings.hooks.Stop.flatMap((h: { hooks: Array<{ command: string }> }) => h.hooks.map((c) => c.command));
  assert.equal(stop.filter((c: string) => c.includes("ttl-stop.ts")).length, 1);
  assert.match(stop.find((c: string) => c.includes("ttl-stop.ts")), /NEXUS_URL='http:\/\/127\.0\.0\.1:18098\/api\/session-routing'/);
  assert.doesNotMatch(settings.statusLine.command, /NEXUS_URL/);
});

test("reinstalar para el vigía de esta copia y no una shell que solo nombre su ruta", async () => {
  const ruta = join(REPO, "console/vigia.py");
  const vigia = spawn("sleep", ["60"], { argv0: `python3 ${ruta}`, stdio: "ignore" });
  const shell = spawn("bash", ["-c", `sleep 60 # python3 ${ruta}`], { stdio: "ignore" });
  const muerto = new Promise((ok) => vigia.on("exit", ok));
  try {
    execFileSync("bash", [join(REPO, "install/install.sh")], { env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), "consola-inst-")), NEXUS_URL: "" } });
    await muerto;
    assert.equal(shell.exitCode, null);
    assert.equal(shell.signalCode, null);
  } finally {
    vigia.kill();
    shell.kill();
  }
});
