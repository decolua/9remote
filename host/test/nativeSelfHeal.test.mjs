// Tests loadNative heals a package whose "exports" map hides ./package.json (node-datachannel does).
// Run: node --test host/test/nativeSelfHeal.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from "fs";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const healModule = join(dirname(fileURLToPath(import.meta.url)), "..", "transport", "nativeSelfHeal.js");

test("heals a missing binary when exports omits package.json", { skip: process.platform === "win32" }, () => {
  const modules = join(mkdtempSync(join(tmpdir(), "9r-heal-")), "node_modules");
  const pkg = join(modules, "fakenative");
  mkdirSync(pkg, { recursive: true });
  mkdirSync(join(modules, ".bin"));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "fakenative", exports: { ".": "./index.cjs" } }));
  writeFileSync(join(pkg, "index.cjs"), [
    "if (!require(\"fs\").existsSync(__dirname + \"/build/ok\")) {",
    "  const e = new Error(\"Cannot find module '../build/Release/fake.node'\"); e.code = \"MODULE_NOT_FOUND\"; throw e;",
    "}",
    "module.exports = { healed: true };",
  ].join("\n"));
  const bin = join(modules, ".bin", "prebuild-install");
  writeFileSync(bin, "#!/bin/sh\nmkdir -p build && touch build/ok\n");
  chmodSync(bin, 0o755);

  const res = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { loadNative } from ${JSON.stringify(healModule)}; console.log(JSON.stringify(loadNative("fakenative")));`,
  ], { env: { ...process.env, NODE_PATH: modules }, encoding: "utf8" });

  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout.trim().split("\n").pop()), { healed: true });
});
