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

export default function (pi: ExtensionAPI) {
  pi.registerCommand("push", {
    description: "Bump the semantic version, commit changes, and push them",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) return;

      const choice = await ctx.ui.select("Version change (Patch is the default):", [
        "Patch",
        "Minor",
        "Major",
      ]);
      if (!choice) {
        ctx.ui.notify("Version push cancelled.", "info");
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

      const entries = ctx.sessionManager.getEntries();
      const assistantText = entries
        .slice()
        .reverse()
        .find((entry) => entry.type === "message" && entry.message.role === "assistant")?.message.content;
      const commitMessage = (Array.isArray(assistantText)
        ? assistantText
            .filter((part): part is { type: "text"; text: string } => part.type === "text")
            .map((part) => part.text)
            .join("\n")
        : typeof assistantText === "string" ? assistantText : "")
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:[-*]\s+|#+\s*)/, "").trim())
        .find((line) => line && !/^implemented:?$/i.test(line) && !/^committed as\b/i.test(line))
        ?.slice(0, 72) || `Update application for v${nextVersion}`;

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

        const pushed = await pi.exec("git", ["push"]);
        if (pushed.code !== 0) {
          throw new Error(pushed.stderr.trim() || "Git push failed.");
        }

        ctx.ui.notify(`Pushed v${nextVersion}: ${commitMessage}`, "info");
      } catch (error) {
        ctx.ui.notify(`Version push failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      } finally {
        ctx.ui.setStatus("push-version", undefined);
      }
    },
  });
}
