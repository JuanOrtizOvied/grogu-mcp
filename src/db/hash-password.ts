import { hashPassword } from '../auth/password.js';

// Prints a PBKDF2 hash for a plaintext password, so an operator can insert the first
// admin row directly in the database:
//
//   npm run admin:hash -- 'mi-contraseña'
//   # -> pbkdf2$100000$<salt>$<hash>
//
//   INSERT INTO cuentas (username, password_hash, rol)
//   VALUES ('root', '<the printed hash>', 'admin');
//
// The password is read from argv (not stored anywhere). Quote it to protect shell
// metacharacters; your shell history may record it, so clear it afterwards if needed.
async function main(): Promise<void> {
  const password = process.argv[2];
  if (!password) {
    console.error("Uso: npm run admin:hash -- '<contraseña>'");
    process.exit(1);
  }
  process.stdout.write((await hashPassword(password)) + '\n');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
