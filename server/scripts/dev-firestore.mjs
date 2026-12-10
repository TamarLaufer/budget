// Local Firestore emulator for development (demo project: it cannot reach a real Firebase
// project). Data is kept in server/.firestore-dev between runs (gitignored); delete that folder to
// start empty. Requires Java 21+ (set JAVA_HOME for this terminal if the default Java is older).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = path.join(root, ".firestore-dev");
const args = ["emulators:start", "--only", "firestore", "--project", "demo-spendo", "--export-on-exit", data];
if (existsSync(data)) args.push("--import", data);

const child = spawn("firebase", args, { cwd: path.join(root, ".."), stdio: "inherit", shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 0));
