#!/usr/bin/env node
/** Check one substantive README per workspace without writing protected paths. */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const REQUIRED_SECTIONS = ["Purpose", "Public API", "Stability", "Frontier markers", "Tests"];

export function readmePath(root, dir, wholePaths) {
  const local = `packages/${dir}/README.md`;
  if (existsSync(join(root, local))) return local;
  // A companion is permitted only where the entire package path is sealed.
  // File- and function-scoped protections do not justify a missing local README.
  const sealed = wholePaths.some(({ path }) => path === `packages/${dir}/`
    || (path === "packages/frontier-*/" && dir.startsWith("frontier-")));
  return sealed ? `docs/packages/${dir}/README.md` : local;
}

export function checkReadmes(root, wholePaths) {
  const problems = [];
  const rows = [];
  for (const dir of readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
    const manifest = join(root, "packages", dir, "package.json");
    if (!existsSync(manifest)) continue;
    const { name } = JSON.parse(readFileSync(manifest, "utf8"));
    const path = readmePath(root, dir, wholePaths);
    rows.push({ name, path });
    const full = join(root, path);
    if (!existsSync(full) || !lstatSync(full).isFile()) {
      problems.push(`${name}: missing regular README at ${path}`);
      continue;
    }
    const text = readFileSync(full, "utf8").replaceAll("\r\n", "\n");
    if (!text.split("\n").includes("# " + name)) problems.push(`${path}: missing package title`);
    for (const section of REQUIRED_SECTIONS) {
      const lines = text.split("\n");
      const start = lines.indexOf("## " + section);
      const following = lines.findIndex((line, index) => index > start && /^#{1,2} /.test(line));
      const content = lines.slice(start + 1, following === -1 ? undefined : following).join("\n").trim();
      if (start < 0 || !content) problems.push(`${path}: missing or empty ${section} section`);
    }
  }
  return { rows, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = process.cwd();
    const { wholePaths } = JSON.parse(readFileSync(join(root, "docs/audit/protected-regions.json"), "utf8"));
    const { rows, problems } = checkReadmes(root, wholePaths);
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exitCode = 1;
    } else {
      const companions = rows.filter(row => row.path.startsWith("docs/")).length;
      console.log(`package READMEs: ${rows.length} workspaces documented, ${companions} protected-path companions`);
    }
  } catch (error) {
    console.error("package READMEs: " + error.message);
    process.exitCode = 1;
  }
}
