import { execSync, spawnSync } from "node:child_process";

export function sh(command, { cwd = process.cwd(), env = process.env } = {}) {
  console.log(`[shell] $ ${command}`);
  const res = spawnSync("bash", ["-euo", "pipefail", "-c", command], {
    cwd,
    env,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (exit ${res.status}): ${command}`);
  }
}

export function shCapture(
  command,
  { cwd = process.cwd(), env = process.env } = {},
) {
  return execSync(command, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
  }).trim();
}

export function setupPackageManagerAndDeps(config) {
  const env = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
  sh("npm install -g corepack@latest", { env });
  sh("corepack enable", { env });
  sh(`corepack prepare "${config.packageManager}" --activate`, { env });
  sh(config.commands.install, { env });
}

export function runQualityGates(config) {
  for (const stepName of ["lint", "typecheck", "build", "test"]) {
    const cmd = config.commands[stepName];
    if (cmd) {
      sh(cmd);
    }
  }
}

export function ensureClaudeCliInstalled() {
  try {
    shCapture("command -v claude");
  } catch {
    sh("npm install -g @anthropic-ai/claude-code");
  }
}
