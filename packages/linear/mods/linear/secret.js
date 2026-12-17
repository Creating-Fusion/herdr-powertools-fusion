// The Linear API key, in the macOS Keychain: service SERVICE, account ACCOUNT. The panel
// reads it into memory at start and never writes it to localStorage, shared state, a log or
// an error message.
//
// `exec` takes no stdin, and a program's arguments can be read by `ps`. So the key is not
// given to `security` as an argument: the command goes into a file in a folder only this user
// can open (chmod 700 before the file is written), `security -i` reads it from stdin, and the
// file is removed at once, whatever happened.
import { appHome, exec } from "herdr";
import * as fs from "fs/promises";
import { sh } from "./sh.js";

export const SERVICE = "herdr-powertools-linear";
export const ACCOUNT = "api-key";

// Linear's personal keys are `lin_api_` and letters and digits. Anything with a quote, a
// space or a new line would break the command file, so it is refused before it is written.
export const validKey = (key) => /^lin_api_[A-Za-z0-9]{16,}$/.test(String(key ?? "").trim());

// The key, or null when none is saved. Rejects when the Keychain cannot be asked.
export async function readKey() {
  const r = await exec("security", ["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"], { timeout: 15000 });
  if (r.code === 44) return null;
  if (r.code !== 0) throw new Error("The Keychain could not be read");
  return r.stdout.trim() || null;
}

export async function saveKey(key) {
  key = String(key ?? "").trim();
  if (!validKey(key)) throw new Error("That doesn't look like a Linear personal API key (lin_api_…)");
  const dir = `${appHome()}/data/linear`;
  const file = `${dir}/keychain-${Date.now()}.cmd`;
  await fs.mkdir(dir, { recursive: true });
  const locked = await exec("chmod", ["700", dir]);
  if (locked.code !== 0) throw new Error("Could not lock the folder for the Keychain request");
  try {
    await fs.writeFile(file, `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w "${key}"\n`);
    const r = await sh(["-c", 'security -i < "$1"', "sh", file], { timeout: 30000 });
    if (r.code !== 0) throw new Error("The Keychain did not save the key");
  } finally {
    await fs.unlink(file).catch(() => {});
  }
}

export async function forgetKey() {
  const r = await exec("security", ["delete-generic-password", "-s", SERVICE, "-a", ACCOUNT], { timeout: 15000 });
  if (r.code !== 0 && r.code !== 44) throw new Error("The Keychain did not remove the key");
}
