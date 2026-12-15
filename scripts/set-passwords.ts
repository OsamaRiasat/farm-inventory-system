// T14 one-off: give every active login a new simple password — a random 6-digit number — and sign them out.
//
//   npx tsx scripts/set-passwords.ts                      # dry run: shows the database and the logins it would change
//   npx tsx scripts/set-passwords.ts --apply --out FILE   # sets them; writes "username  password  (name)" to FILE
//
// DATABASE_URL picks the database (production: Neon's unpooled URL, passed on the command line, never saved).
// Keep FILE outside the repo and delete it once the passwords are handed over. The audit log gets one
// "set_password" entry per login, without the password.

import "dotenv/config";
import { randomInt } from "node:crypto";
import { writeFileSync } from "node:fs";
import { nowStamp } from "@/lib/dates";
import { db } from "@/server/db";
import { hashPassword } from "@/server/password";

const BY = "Developer (password reset, T14)";

async function main() {
  const apply = process.argv.includes("--apply");
  const outAt = process.argv.indexOf("--out");
  const out = outAt > 0 ? process.argv[outAt + 1] : undefined;
  if (apply && !out) throw new Error("--apply needs --out FILE (outside the repo) for the new passwords.");
  if (out && out.startsWith(process.cwd())) throw new Error("Write the passwords outside the repo.");

  console.log(`Database: ${new URL(process.env.DATABASE_URL ?? "postgres://unset").host}`);
  const users = await db().user.findMany({ where: { active: true }, orderBy: { username: "asc" } });
  const used = new Set<string>();
  const next = () => {
    let p: string;
    do p = String(randomInt(100_000, 1_000_000));
    while (used.has(p));
    used.add(p);
    return p;
  };
  const rows = users.map((u) => ({ user: u, password: next() }));
  if (!apply) {
    for (const { user } of rows) console.log(`  would change  ${user.username.padEnd(12)} (${user.name})`);
    console.log(`Dry run: ${rows.length} logins. Add --apply --out FILE to set them.`);
    return;
  }

  await db().$transaction(async (tx) => {
    for (const { user, password } of rows) {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null } });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.auditEntry.create({
        data: { at: nowStamp(), user: BY, farmId: user.farmId, action: "set_password", recordId: user.id, recordNo: user.username },
      });
    }
  }, { timeout: 120_000 });
  writeFileSync(out!, rows.map(({ user, password }) => `${user.username.padEnd(12)} ${password}  (${user.name})`).join("\n") + "\n", { mode: 0o600 });
  console.log(`Set ${rows.length} passwords; everyone is signed out. List written to ${out}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
