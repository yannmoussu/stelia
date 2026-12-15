import { copyStorage } from '../repositories/snapshot.js';

const [, , op, source, destination, ...rest] = process.argv;
if ((op !== 'backup' && op !== 'restore') || !source || !destination || rest.length) {
  console.error('Utilisation : npm run storage -w backend -- backup|restore source.sqlite destination-neuve.sqlite');
  process.exitCode = 2;
} else {
  try {
    console.log(JSON.stringify(copyStorage(source, destination, op)));
    if (op === 'restore') {
      console.log('Sessions révoquées. Vérifiez le décompte et rapprochez la facturation avant de basculer SQLITE_PATH.');
    }
  } catch {
    // Includes parser failures which may contain the underlying stored values.
    console.error('Copie impossible. Vérifiez la source, son intégrité et la disponibilité d’une destination neuve.');
    process.exitCode = 1;
  }
}
