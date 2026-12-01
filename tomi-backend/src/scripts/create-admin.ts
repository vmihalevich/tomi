import bcrypt from 'bcryptjs';
import { pool, one, q } from '../db/pool.js';

/**
 * Creates the first admin, or promotes an existing account.
 * Usage: npm run create-admin -- you@example.com 'a good password'
 *
 * There is deliberately no way to become an admin through the API. The only path is
 * shell access to the server.
 */
async function main(): Promise<void> {
  const [email, password] = process.argv.slice(2);
  if (!email || !password) {
    console.error("usage: npm run create-admin -- <email> '<password>'");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('password must be at least 8 characters');
    process.exit(1);
  }

  const hash = await bcrypt.hash(password, 12);
  const existing = await one<{ id: number }>('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);

  if (existing) {
    await q(
      `UPDATE users SET pass = $1, role = 'admin', unlimited = true, disabled = false,
                        token_version = token_version + 1
        WHERE id = $2`,
      [hash, existing.id],
    );
    console.log(`promoted ${email} to admin (password reset, existing tokens revoked)`);
  } else {
    const u = await one<{ id: number }>(
      `INSERT INTO users (email, pass, role, unlimited) VALUES ($1, $2, 'admin', true) RETURNING id`,
      [email.toLowerCase(), hash],
    );
    console.log(`created admin ${email} (id ${u?.id})`);
  }

  await pool.end();
}

void main();
