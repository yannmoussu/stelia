import { hashPassword } from './password.js';
import { readSecret } from './read-secret.js';

try {
  const password = await readSecret('Mot de passe (12 caractères minimum, saisie masquée)');
  if (password.length > 1_024) throw new Error('Le mot de passe ne peut pas dépasser 1024 caractères.');
  process.stdout.write(`${await hashPassword(password)}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Impossible de créer le hash.'}\n`);
  process.exitCode = 1;
}
