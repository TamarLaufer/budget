// Assembles the Cloud Functions deploy folder, server/functions/: the compiled code, the
// production dependencies' manifest and the lockfile. Nothing else is uploaded, in particular
// no .env file (the old server's local settings), no sources and no tests.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "functions");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

// Replace the contents, not the folder, which a terminal or editor may have open.
mkdirSync(out, { recursive: true });
for (const entry of ["dist", "package.json", "package-lock.json"]) rmSync(path.join(out, entry), { recursive: true, force: true });
cpSync(path.join(root, "dist"), path.join(out, "dist"), { recursive: true, filter: (f) => !f.endsWith(".map") });
cpSync(path.join(root, "package-lock.json"), path.join(out, "package-lock.json"));
writeFileSync(
  path.join(out, "package.json"),
  `${JSON.stringify(
    {
      name: pkg.name,
      version: pkg.version,
      private: true,
      type: "module",
      main: "dist/server/src/functions.js",
      engines: { node: "22" },
      dependencies: pkg.dependencies,
      // Listed so the lockfile matches (`npm ci`); nothing in them is loaded at run time.
      devDependencies: pkg.devDependencies,
    },
    null,
    2,
  )}\n`,
);
console.log(`Prepared ${path.relative(process.cwd(), out) || out}`);
