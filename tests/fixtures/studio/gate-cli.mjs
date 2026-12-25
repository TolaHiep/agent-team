const args = process.argv.slice(2);
for (const flag of [
  "--pull=never",
  "--network=none",
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
])
  if (!args.includes(flag)) throw new Error("unsafe gate");
const mount = args.find(
  (a) => a.startsWith("type=bind,source=") && a.endsWith("target=/project"),
);
const root = mount.slice(
  "type=bind,source=".length,
  -",target=/project".length,
);
const { spawnSync } = await import("node:child_process");
const { readFileSync } = await import("node:fs");
const { join } = await import("node:path");
const config = JSON.parse(
  readFileSync(join(root, ".team", "gate.config.json"), "utf8"),
);
const result = spawnSync((config.phase4 ?? config).test_cmd, {
  cwd: root,
  shell: true,
  stdio: "inherit",
});
process.exitCode = result.status ?? 1;
