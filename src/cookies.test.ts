import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "mlco-home-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

/** A profile cookie database holding one unencrypted Mercado Libre session cookie, last written at `mtime`. */
function profile(root: string, mtime: Date) {
  const dir = join(home, ".config", root, "Default");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "Cookies");
  const db = new Database(file);
  db.run("create table meta (key text, value text)");
  db.run("insert into meta values ('version', '24')");
  db.run(`create table cookies (host_key text, name text, encrypted_value blob, value text, path text,
    expires_utc integer, is_secure integer, is_httponly integer, samesite integer)`);
  db.run("insert into cookies values ('.mercadolibre.com.co', 'ssid', x'', 'session', '/', 0, 1, 1, 0)");
  db.close();
  utimesSync(file, mtime, mtime);
}

// Profile roots are read from HOME when the module loads, so the choice runs in a process with a fake home.
function autoBrowser() {
  const script = `import { loadCookies } from ${JSON.stringify(join(import.meta.dir, "cookies.ts"))};
    console.log(loadCookies().browser ?? "none")`;
  const out = Bun.spawnSync(["bun", "-e", script], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config") } });
  return out.stdout.toString().trim();
}

test("auto reads the browser used most recently, not the first one installed", () => {
  profile("BraveSoftware/Brave-Browser", new Date("2026-10-01"));
  profile("net.imput.helium", new Date("2026-11-20"));
  expect(autoBrowser()).toBe("helium");
  const brave = join(home, ".config/BraveSoftware/Brave-Browser/Default/Cookies");
  utimesSync(brave, new Date("2026-11-25"), new Date("2026-11-25"));
  expect(autoBrowser()).toBe("brave");
});
