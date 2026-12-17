import { appHome, readTextFile } from "herdr";
import * as fs from "fs/promises";
import { sh } from "./sh.js";

// Herdr puts its core's directory on PATH, including Windows and WSL installs
// that ship a herdr-core executable without the hc alias. Honor a custom core
// path as well. The request travels on stdin as one JSON-RPC line.
const CONNECT = `case "$2" in "~/"*) set -- "$1" "$HOME/\${2#??}";; esac
for core in "$2" herdr-core hc; do
  [ -n "$core" ] || continue
  case "$("$core" --version 2>/dev/null)" in
    "hc "*) printf '%s\\n' "$1" | "$core" connect; exit $?;;
  esac
done
exit 1`;

export async function readLayoutDocument(machine) {
  const request = JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "doc.get",
    params: { name: "herdr-app", ...(machine ? { on: machine } : {}) },
  });
  const text = await readTextFile(appHome() + "/settings.json");
  const configured = JSON.parse(text || "{}")?.core;
  const result = await sh(["-c", CONNECT, "pane-menu", request, typeof configured === "string" ? configured : ""], { timeout: 5000 });
  if (result.code !== 0) throw new Error("Cannot connect to Herdr Core");
  const reply = JSON.parse(result.stdout);
  if (reply.id !== 1 || reply.error || !reply.result?.value) throw new Error("Cannot read the layout");
  return reply.result.value;
}

// Split all (grid.js) reads the version with the document and writes it back with it: the core
// refuses a write whose version is no longer current, so a layout changed in between is never
// overwritten. The write's request can be as large as the document (up to 1 MiB), too long for
// a command line, so it goes through a file in the Herdr home that is removed right after.
const CONNECT_FILE = `case "$2" in "~/"*) set -- "$1" "$HOME/\${2#??}";; esac
for core in "$2" herdr-core hc; do
  [ -n "$core" ] || continue
  case "$("$core" --version 2>/dev/null)" in
    "hc "*) "$core" connect < "$1"; exit $?;;
  esac
done
exit 1`;

async function core() {
  const text = await readTextFile(appHome() + "/settings.json");
  const configured = JSON.parse(text || "{}")?.core;
  return typeof configured === "string" ? configured : "";
}

export async function readVersionedDocument(machine) {
  const request = JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "doc.get",
    params: { name: "herdr-app", ...(machine ? { on: machine } : {}) },
  });
  const result = await sh(["-c", CONNECT, "pane-menu", request, await core()], { timeout: 5000 });
  if (result.code !== 0) throw new Error("Cannot connect to Herdr Core");
  const reply = JSON.parse(result.stdout);
  if (reply.id !== 1 || reply.error || !reply.result?.value || typeof reply.result.version !== "number")
    throw new Error("Cannot read the layout");
  return { value: reply.result.value, version: reply.result.version };
}

export async function writeLayoutDocument(machine, value, version) {
  const dir = appHome() + "/data/pane-menu";
  const file = `${dir}/doc-set-${Date.now()}.json`;
  await fs.mkdir(dir, { recursive: true });
  try {
    await fs.writeFile(file, JSON.stringify({
      jsonrpc: "2.0", id: 2, method: "doc.set",
      params: { name: "herdr-app", value, version, ...(machine ? { on: machine } : {}) },
    }) + "\n");
    const result = await sh(["-c", CONNECT_FILE, "pane-menu", file, await core()], { timeout: 5000 });
    if (result.code !== 0) throw new Error("Cannot connect to Herdr Core");
    const reply = JSON.parse(result.stdout);
    if (reply.id !== 2 || reply.error || typeof reply.result?.version !== "number") throw new Error("The layout changed");
  } finally {
    await fs.unlink(file).catch(() => {});
  }
}
