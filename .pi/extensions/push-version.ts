import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

type VersionChange = "patch" | "minor" | "major";

const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function bumpVersion(version: string, change: VersionChange): string {
  const match = version.match(SEMVER_PATTERN);
  if (!match) throw new Error(`Invalid semantic version: ${version}`);

  let major = Number(match[1]);
  let minor = Number(match[2]);
  let patch = Number(match[3]);
  if (change === "major") {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (change === "minor") {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

async function rebaseOntoRemote(pi: ExtensionAPI, autostash = false): Promise<void> {
  const result = await pi.exec("git", ["pull", "--rebase", ...(autostash ? ["--autostash"] : [])]);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || "Could not synchronize with the remote branch.");
  }
}

function wasRejectedForRemoteChanges(stderr: string): boolean {
  return /fetch first|non-fast-forward|remote contains work|failed to push some refs/i.test(stderr);
}

async function pushWithRetry(pi: ExtensionAPI): Promise<void> {
  let pushed = await pi.exec("git", ["push"]);
  if (pushed.code === 0) return;

  if (!wasRejectedForRemoteChanges(pushed.stderr)) {
    throw new Error(pushed.stderr.trim() || "Git push failed.");
  }

  await rebaseOntoRemote(pi);
  pushed = await pi.exec("git", ["push"]);
  if (pushed.code !== 0) {
    throw new Error(pushed.stderr.trim() || "Git push failed after synchronizing with the remote branch.");
  }
}

async function tagAndPushVersion(pi: ExtensionAPI, version: string): Promise<void> {
  const tagName = `v${version}`;
  const tagged = await pi.exec("git", ["tag", "-a", tagName, "-m", `Release ${tagName}`]);
  if (tagged.code !== 0) {
    throw new Error(tagged.stderr.trim() || `Could not create tag ${tagName}.`);
  }

  const pushed = await pi.exec("git", ["push", "origin", tagName]);
  if (pushed.code !== 0) {
    throw new Error(pushed.stderr.trim() || `Could not push tag ${tagName}.`);
  }
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("push", {
    description: "Commit uncommitted work, bump the semantic version, tag the release, and push",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;

      ctx.ui.setStatus("push-version", "Synchronizing with the remote branch...");
      try {
        await rebaseOntoRemote(pi, true);

        ctx.ui.setStatus("push-version", "Checking for uncommitted work...");
        const status = await pi.exec("git", ["status", "--porcelain"]);
        if (status.code !== 0) {
          throw new Error(status.stderr.trim() || "Could not check the Git worktree.");
        }
        if (status.stdout.trim()) {
          const staged = await pi.exec("git", ["add", "-A"]);
          if (staged.code !== 0) {
            throw new Error(staged.stderr.trim() || "Could not stage uncommitted work.");
          }

          const checkpoint = await pi.exec("git", ["commit", "-m", "Checkpoint before version push"]);
          if (checkpoint.code !== 0) {
            throw new Error(checkpoint.stderr.trim() || "Could not commit uncommitted work.");
          }
        }
      } catch (error) {
        ctx.ui.notify(`Version push failed: ${error instanceof Error ? error.message : String(error)}`, "error");
        ctx.ui.setStatus("push-version", undefined);
        return;
      }

      const choice = await ctx.ui.select("Version change (Patch is the default):", [
        "Patch",
        "Minor",
        "Major",
      ]);
      if (!choice) {
        ctx.ui.notify("Version push cancelled.", "info");
        ctx.ui.setStatus("push-version", undefined);
        return;
      }

      const change = choice.toLowerCase() as VersionChange;
      const packagePath = join(ctx.cwd, "package.json");
      const packageJson = JSON.parse(await readFile(packagePath, "utf8")) as {
        version?: string;
        [key: string]: unknown;
      };
      const currentVersion = packageJson.version;
      if (!currentVersion) throw new Error("package.json has no version.");
      const nextVersion = bumpVersion(currentVersion, change);
      packageJson.version = nextVersion;
      await writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`, "utf8");

      const commitMessage = `Bump version to v${nextVersion}`;

      ctx.ui.setStatus("push-version", `Preparing v${nextVersion}...`);
      try {
        await pi.exec("git", ["add", "-A"]);
        const commit = await pi.exec("git", ["commit", "-m", commitMessage]);
        if (commit.code !== 0) {
          throw new Error(commit.stderr.trim() || "Git commit failed.");
        }

        const versionFile = await pi.exec("node", ["scripts/write-version.mjs"]);
        if (versionFile.code !== 0) {
          throw new Error(versionFile.stderr.trim() || "Could not generate version.json.");
        }

        await pushWithRetry(pi);
        await tagAndPushVersion(pi, nextVersion);

        ctx.ui.notify(`Pushed and tagged v${nextVersion}: ${commitMessage}`, "info");
      } catch (error) {
        ctx.ui.notify(`Version push failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      } finally {
        ctx.ui.setStatus("push-version", undefined);
      }
    },
  });
}
