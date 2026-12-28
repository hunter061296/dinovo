import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcrypt";
import { generatePassword, hashPassword, passwordSchema, PUBLIC_DEV_PASSWORD } from "./passwords";

// Runs on every production deploy, after seeding. Any account still on the public dev password gets
// a private one, and its existing sessions end. Admins get ADMIN_PASSWORD, or a generated password
// printed once to the deploy log, so whoever runs the deployment can always get back in. Everyone
// else gets a random password that an admin resets from the Users page.
export async function secureAccounts(
  prisma: PrismaClient,
  configuredPassword: string | undefined = process.env.ADMIN_PASSWORD,
  log: (message: string) => void = console.log,
): Promise<void> {
  const users = await prisma.user.findMany();
  const exposed = [];
  for (const user of users) {
    if (await bcrypt.compare(PUBLIC_DEV_PASSWORD, user.passwordHash)) exposed.push(user);
  }
  if (exposed.length === 0) return;

  const usable = passwordSchema.safeParse(configuredPassword).success;
  if (configuredPassword && !usable) {
    log("ADMIN_PASSWORD is too short, too long or publicly known, so it was ignored.");
  }
  const adminPassword = usable ? configuredPassword! : generatePassword();

  const admins = exposed.filter((u) => u.role === "ADMIN");
  // Log before writing: if this process dies midway, the password in use is still recoverable.
  if (admins.length > 0) {
    log(
      `Replacing the public default password for ${admins.map((u) => u.email).join(", ")}. ` +
        (usable
          ? "Sign in with the ADMIN_PASSWORD environment variable, then change it in the app."
          : `Sign in with this one-time generated password, then change it in the app: ${adminPassword}`),
    );
  }
  const updates = await Promise.all(
    exposed.map(async (user) => ({
      id: user.id,
      passwordHash: await hashPassword(user.role === "ADMIN" ? adminPassword : generatePassword()),
    })),
  );
  await prisma.$transaction(
    updates.map(({ id, passwordHash }) =>
      prisma.user.update({ where: { id }, data: { passwordHash, tokenVersion: { increment: 1 } } }),
    ),
  );
  const others = exposed.filter((u) => u.role !== "ADMIN");
  if (others.length > 0) {
    log(`Also replaced it for ${others.map((u) => u.email).join(", ")}. An admin can set new passwords on the Users page.`);
  }
}
