import fs from 'node:fs/promises';
import path from 'node:path';
import { dataPath } from '../server/config.ts';
import { putObject } from '../server/storage/index.ts';

/**
 * Migration unique : pousse vers Vercel Blob les fichiers déjà présents sur le disque local,
 * sous les mêmes clés relatives (files/…, public/…, scorm/…, backups/…). Un objet déjà
 * présent dans le magasin est ignoré. La base de données n'est jamais touchée :
 *
 *   BLOB_READ_WRITE_TOKEN=… node scripts/sync-storage-to-blob.ts
 */

const DIRECTORIES = ['files', 'public', 'scorm', 'backups'] as const;

const directoryExists = async (directory: string): Promise<boolean> => {
  try {
    const stat = await fs.stat(directory);
    return stat.isDirectory();
  } catch {
    return false;
  }
};

const filesUnder = async (directory: string): Promise<string[]> => {
  const entries = await fs.readdir(directory, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
};

const existsInBlob = async (key: string): Promise<boolean> => {
  const { head } = await import('@vercel/blob');
  try {
    await head(key);
    return true;
  } catch {
    return false;
  }
};

if (!process.env.BLOB_READ_WRITE_TOKEN) {
  console.error('BLOB_READ_WRITE_TOKEN manquant : le magasin Blob est inaccessible.');
  process.exit(1);
}

let pushed = 0;
let ignored = 0;
for (const top of DIRECTORIES) {
  const root = dataPath(top);
  if (!(await directoryExists(root))) {
    console.log(`${top}/ : absent du disque local, rien à pousser.`);
    continue;
  }
  for (const file of await filesUnder(root)) {
    const key = path.relative(dataPath(), file).split(path.sep).join('/');
    // Restes d'écritures interrompues : jamais un contenu valide, on ne les migre pas.
    if (key.endsWith('.tmp')) continue;
    if (await existsInBlob(key)) {
      console.log(`ignoré (déjà dans le magasin) : ${key}`);
      ignored += 1;
      continue;
    }
    await putObject(key, await fs.readFile(file));
    console.log(`poussé : ${key}`);
    pushed += 1;
  }
}

console.log('');
console.log(`Terminé : ${pushed} objet(s) poussé(s), ${ignored} ignoré(s).`);
