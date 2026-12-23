import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { ScormPackageDto } from '../../shared/api/content.ts';
import { dataPath } from '../config.ts';
import type { Db } from '../db/client.ts';
import * as contentRepo from '../db/repositories/content.ts';
import type { ScormAttemptListRow, ScormPackageRow } from '../db/repositories/content.ts';
import { badRequest, notFound } from '../errors.ts';
import { readEncrypted, storeEncrypted } from '../media/store.ts';
import type { UploadedFile } from '../media/upload.ts';
import { displayName } from '../lib/serializers.ts';
import { isBlobStorage } from '../storage/index.ts';

/**
 * Contenus SCORM 1.2 et 2004. Le colis versé est contrôlé (archive, manifeste), conservé
 * chiffré, et déployé hors de tout chemin accessible sans passage par le serveur : chaque
 * fichier se lit à un inscrit identifié, jamais par une adresse directe. Le lecteur hôte
 * parle le protocole SCORM (API JavaScript) et range ce que le SCO déclare.
 */

const MAX_ENTRIES = 4000;
const MAX_TOTAL_BYTES = 400 * 1024 * 1024;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SUSPEND_DATA = 4096;

const SCORM_DIR = (packageId: number): string => path.join('scorm', String(packageId));

/** Racine du déploiement d'un colis : données locales, ou disque éphémère de l'instance en Blob. */
const deployedRoot = (packageId: number): string =>
  isBlobStorage()
    ? path.join(os.tmpdir(), 'universite-valmont', 'scorm', String(packageId))
    : dataPath(SCORM_DIR(packageId));

interface ManifestInfo {
  version: '1.2' | '2004';
  title: string;
  launchUrl: string;
  items: Array<{ title: string; href: string | null }>;
}

const tagText = (xml: string, tag: string): string => {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return (match?.[1] ?? '').trim();
};

const attr = (element: string, name: string): string | null => {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(element);
  return match?.[1] ?? null;
};

const attrNS = (element: string, localName: string): string | null => {
  // Préfixe inconnu (adlcp:, adlnav:…) : on ne retient que le nom local.
  const match = new RegExp(`\\b[\\w.-]+:${localName}\\s*=\\s*"([^"]*)"`, 'i').exec(element);
  return match?.[1] ?? null;
};

/** Extrait du manifeste la version, le titre, la ressource de lancement et les éléments. */
export function parseManifest(xml: string): ManifestInfo {
  const is2004 = /imscp_v1p1/.test(xml) && /(?:adlcp_v1p3|adlcp_v1p2S)/.test(xml);
  const version: '1.2' | '2004' = is2004 ? '2004' : '1.2';
  if (!/<manifest[\s>]/i.test(xml))
    throw badRequest('Ce fichier n’est pas un contenu SCORM : manifeste imsmanifest.xml absent ou vide.');

  const resources = [...xml.matchAll(/<resource\b[^>]*>[\s\S]*?<\/resource>|<resource\b[^>]*\/>/gi)].map(
    (match) => match[0],
  );
  if (resources.length === 0) throw badRequest('Manifeste SCORM sans ressource : aucune matière à lancer.');

  const byIdentifier = new Map<string, string>();
  for (const resource of resources) {
    const identifier = attr(resource, 'identifier');
    if (identifier) byIdentifier.set(identifier, resource);
  }
  const launchOf = (resource: string): string | null =>
    attr(resource, 'href') ?? /<file\b[^>]*href="([^"]*)"/i.exec(resource)?.[1] ?? null;

  // Ressource de lancement : la première matière SCO ; sinon la première ressource avec adresse.
  let launchUrl: string | null = null;
  for (const resource of resources) {
    if ((attrNS(resource, 'scormtype') ?? attrNS(resource, 'scormType')) === 'sco') {
      launchUrl = launchOf(resource);
      if (launchUrl) break;
    }
  }
  launchUrl ??= resources.map(launchOf).find((href): href is string => Boolean(href)) ?? null;
  if (!launchUrl) throw badRequest('Manifeste SCORM sans adresse de lancement.');

  const orgXml = tagText(xml, 'organization') || xml;
  const items = [...orgXml.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>|<item\b[^>]*\/>/gi)].flatMap((match) => {
    const element = match[0];
    const title = tagText(element, 'title') || attr(element, 'identifier') || 'Élément';
    const ref = attr(element, 'identifierref');
    const href = ref ? launchOf(byIdentifier.get(ref) ?? '') : null;
    return [{ title, href }];
  });

  const manifestTitle = tagText(xml, 'title') || tagText(orgXml, 'title');
  return { version, title: manifestTitle || 'Contenu SCORM', launchUrl, items };
}

/** Contrôle l'archive et dépose ses fichiers hors de tout chemin public. */
function deploy(zipPath: Buffer, packageId: number): void {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  if (entries.length === 0) throw badRequest('Archive vide : aucun contenu SCORM à déployer.');
  if (entries.length > MAX_ENTRIES) throw badRequest(`Archive trop fournie : ${MAX_ENTRIES} fichiers au plus.`);
  let total = 0;
  const root = path.resolve(deployedRoot(packageId));
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/');
    if (path.isAbsolute(name) || name.split('/').includes('..')) {
      throw badRequest('Archive refusée : un de ses fichiers sortirait du dossier du contenu.');
    }
    if (entry.isDirectory) continue;
    const size = entry.header.size;
    total += size;
    if (total > MAX_TOTAL_BYTES) throw badRequest('Archive trop lourde une fois décomprimée.');
    if (size > MAX_FILE_BYTES) throw badRequest(`Fichier trop lourd dans l'archive : ${name}`);
    const target = path.resolve(root, name);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw badRequest('Archive refusée : un de ses fichiers sortirait du dossier du contenu.');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.getData(), { mode: 0o600 });
  }
  if (!fs.existsSync(path.join(root, 'imsmanifest.xml'))) {
    throw badRequest(
      'Ce fichier n’est pas un contenu SCORM : manifeste imsmanifest.xml absent à la racine de l’archive.',
    );
  }
}

/** Reçoit une archive SCORM, la vérifie, la conserve chiffrée et la déploie. */
export async function uploadScormPackage(
  db: Db,
  input: {
    programId: number;
    file: UploadedFile;
    uploadedBy: number;
  },
): Promise<ScormPackageRow> {
  const manifestName = findManifestName(input.file.buffer);
  if (!manifestName) {
    throw badRequest(
      'Ce fichier n’est pas un contenu SCORM : manifeste imsmanifest.xml absent à la racine de l’archive.',
    );
  }
  const zip = new AdmZip(input.file.buffer);
  const manifest = parseManifest(zip.readAsText(manifestName) ?? '');
  const media = await storeEncrypted(db, {
    kind: 'scorm',
    ownerId: input.uploadedBy,
    originalName: input.file.originalName,
    mime: 'application/zip',
    buffer: input.file.buffer,
    metadata: { document: 'scorm_package', title: manifest.title, version: manifest.version },
  });
  const row = await contentRepo.insertScormPackage(db, {
    program_id: input.programId,
    media_id: media.id,
    original_name: input.file.originalName,
    title: manifest.title,
    version: manifest.version,
    launch_url: manifest.launchUrl,
    items_json: manifest.items,
    uploaded_by: input.uploadedBy,
  });
  deploy(input.file.buffer, row.id);
  return row;
}

/**
 * Crée un colis à partir d'un média déjà stocké (téléversement direct du navigateur vers
 * le Blob) : mêmes contrôles que le téléversement classique, sans réception ni rechiffrement.
 */
export async function createPackageFromMedia(
  db: Db,
  input: { programId: number; mediaId: number; ownerId: number; title: string; originalName: string },
): Promise<ScormPackageRow> {
  const media = await readEncrypted(db, input.mediaId);
  if (!media) throw notFound('Média introuvable.');
  const manifestName = findManifestName(media.buffer);
  if (!manifestName) {
    throw badRequest(
      'Ce fichier n’est pas un contenu SCORM : manifeste imsmanifest.xml absent à la racine de l’archive.',
    );
  }
  const manifest = parseManifest(new AdmZip(media.buffer).readAsText(manifestName) ?? '');
  const row = await contentRepo.insertScormPackage(db, {
    program_id: input.programId,
    media_id: input.mediaId,
    original_name: input.originalName,
    title: input.title,
    version: manifest.version,
    launch_url: manifest.launchUrl,
    items_json: manifest.items,
    uploaded_by: input.ownerId,
  });
  deploy(media.buffer, row.id);
  return row;
}

const findManifestName = (buffer: Buffer): string | null => {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry('imsmanifest.xml');
  return entry && !entry.isDirectory ? 'imsmanifest.xml' : null;
};

/** Retire un colis : ses fichiers déployés d'abord, puis sa ligne. */
export async function deleteScormPackage(db: Db, packageId: number): Promise<void> {
  const row = await contentRepo.findScormPackage(db, packageId);
  if (!row) throw notFound('Contenu SCORM introuvable.');
  if (row.module_id) throw badRequest('Ce contenu est attaché à un module : détachez-le d’abord.');
  await db.execute('DELETE FROM scorm_packages WHERE id = $1', [packageId]);
  await fs.promises.rm(deployedRoot(packageId), { recursive: true, force: true });
}

/** Rematérialisations en cours : une seule décompression par colis, malgré les demandes concurrentes. */
const materializing = new Map<number, Promise<void>>();

/** Redéploie un colis depuis son média chiffré : le disque d'une instance Blob est éphémère. */
async function materializePackage(db: Db, packageId: number): Promise<void> {
  const pending = materializing.get(packageId);
  if (pending) return pending;
  const promise = (async () => {
    const row = await contentRepo.findScormPackage(db, packageId);
    if (!row) return;
    const media = await readEncrypted(db, row.media_id);
    if (media) deploy(media.buffer, packageId);
  })();
  materializing.set(packageId, promise);
  try {
    await promise;
  } finally {
    materializing.delete(packageId);
  }
}

/** Fichier déployé, lisible dans la limite du dossier du colis ; rematérialisé au besoin en Blob. */
export async function deployedFile(db: Db, packageId: number, relativePath: string): Promise<Buffer | null> {
  const root = path.resolve(deployedRoot(packageId));
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(target) && isBlobStorage()) await materializePackage(db, packageId);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return null;
  return fs.readFileSync(target);
}

const MIME_BY_EXTENSION: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

export function mimeOfName(name: string): string {
  return MIME_BY_EXTENSION[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
}

export function toPackageDto(row: ScormPackageRow): ScormPackageDto {
  const items = Array.isArray(row.items_json) ? (row.items_json as Array<{ title: string }>) : [];
  return {
    id: row.id,
    programId: row.program_id,
    title: row.title,
    version: row.version,
    originalName: row.original_name,
    launchUrl: row.launch_url,
    itemCount: items.length,
    moduleId: row.module_id,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at.toISOString(),
  };
}

const STATUSES = new Set(['incomplete', 'completed', 'passed', 'failed']);

/** Runtime du lecteur hôte : valeurs par défaut du modèle SCORM, bornées. */
const defaultRuntime = (): Record<string, string> => ({
  'cmi.core.lesson_status': 'not attempted',
  'cmi.core.score.raw': '',
  'cmi.core.lesson_location': '',
  'cmi.core.exit': '',
  'cmi.suspend_data': '',
});

/** Valeurs par défaut du runtime, rendues au lecteur avant toute écriture du SCO. */
export const defaultScormRuntime = defaultRuntime;

const normalizeRuntime = (value: unknown): Record<string, string> => {
  const source = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const runtime = defaultRuntime();
  for (const [key, raw] of Object.entries(source)) {
    if (key in runtime && typeof raw === 'string') runtime[key] = raw.slice(0, MAX_SUSPEND_DATA);
  }
  return runtime;
};

export interface ScormSetOutcome {
  ok: boolean;
  errorCode: string;
  value?: string;
}

const SETTABLE = new Set(Object.keys(defaultRuntime()));

/** Runtime rendu au client : chaînes seulement, bornées. */
export function normalizeRuntimeOf(value: unknown): Record<string, string> {
  const source = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return Object.fromEntries(
    Object.entries(source)
      .filter(([, v]) => typeof v === 'string')
      .map(([k, v]) => [k, (v as string).slice(0, MAX_SUSPEND_DATA)]),
  );
}

/** Lecture d'une clé du modèle, telle que LMSGetValue la rend au SCO. */
export function runtimeGet(
  row: ScormAttemptListRow | contentRepo.ScormAttemptRow | null,
  key: string,
): ScormSetOutcome {
  const runtime = normalizeRuntime(row?.runtime_json);
  if (!SETTABLE.has(key)) return { ok: false, errorCode: '401' };
  return { ok: true, errorCode: '0', value: runtime[key] ?? '' };
}

/**
 * Écriture d'une clé. Le statut déclaré par le SCO fait foi : « completed » ou « passed »
 * clôt l'essai, « failed » le marque échoué, avec la note qu'il déclare (0 à 100).
 */
export function runtimeApply(runtime: Record<string, string>, key: string, value: string): ScormSetOutcome {
  if (!SETTABLE.has(key)) return { ok: false, errorCode: '401' };
  const trimmed = value.slice(0, MAX_SUSPEND_DATA);
  if (key === 'cmi.core.lesson_status' && !STATUSES.has(trimmed) && trimmed !== 'not attempted') {
    return { ok: false, errorCode: '406' };
  }
  if (key === 'cmi.core.score.raw' && trimmed !== '') {
    const score = Number(trimmed);
    if (!Number.isFinite(score) || score < 0 || score > 100) return { ok: false, errorCode: '406' };
  }
  runtime[key] = trimmed;
  return { ok: true, errorCode: '0' };
}

const CLOSED = new Set(['completed', 'passed', 'failed']);

export function outcomeOf(runtime: Record<string, string>): { status: string; scorePercent: number | null } {
  const declared = runtime['cmi.core.lesson_status'] ?? 'not attempted';
  const rawScore = Number(runtime['cmi.core.score.raw']);
  const scorePercent = Number.isFinite(rawScore) && runtime['cmi.core.score.raw'] !== '' ? rawScore : null;
  const status = CLOSED.has(declared)
    ? declared === 'failed'
      ? 'failed'
      : 'completed'
    : declared === 'not attempted'
      ? 'incomplete'
      : 'incomplete';
  return { status, scorePercent };
}

/** Nom affichable du tentateur, tel que le suivi le rend à l'équipe. */
export const attemptStudentName = (row: ScormAttemptListRow): string =>
  displayName({
    first_name: row.student_first_name,
    last_name: row.student_last_name,
    anonymized_at: row.student_anonymized_at,
  });

/** Suivi des essais d'un colis, tel que l'équipe le lit. */
export async function listScormAttemptsOf(
  db: Db,
  packageId: number,
): Promise<
  Array<{ userId: number; studentName: string; status: string; scorePercent: number | null; lastAccessAt: string }>
> {
  const rows = await contentRepo.listScormAttempts(db, packageId);
  return rows.map((row) => ({
    userId: row.user_id,
    studentName: attemptStudentName(row),
    status: row.status,
    scorePercent: row.score_percent === null ? null : Number(row.score_percent),
    lastAccessAt: row.last_access_at.toISOString(),
  }));
}

/** Ce qu'il faut pour lancer un colis : sa formation, sa matière d'entrée, son titre, sa version. */
export async function findScormLaunchContext(
  db: Db,
  packageId: number,
): Promise<{ program_id: number; launch_url: string; title: string; version: '1.2' | '2004' } | null> {
  const row = await contentRepo.findScormPackage(db, packageId);
  if (!row) return null;
  return { program_id: row.program_id, launch_url: row.launch_url, title: row.title, version: row.version };
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * Coquille de lancement : le SCO court dans un cadre, et l'hôte expose dans son parent
 * l'API JavaScript attendue (SCORM 1.2 : API ; 2004 : API_1484_11). Les lectures viennent
 * du runtime côté serveur, les écritures sont poussées au commit et à la fermeture.
 */
export function buildLaunchHtml(input: {
  title: string;
  version: '1.2' | '2004';
  launchUrl: string;
  watermark: string;
  csrfToken: string;
  baseUrl: string;
}): string {
  const api = input.version === '2004' ? 'API_1484_11' : 'API';
  const statusKey = input.version === '2004' ? 'cmi.completion_status' : 'cmi.core.lesson_status';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${escapeHtml(input.title)}</title>
<style>
  html, body { margin: 0; height: 100%; background: #114B36; }
  .frame { position: absolute; inset: 0; bottom: 28px; border: 0; width: 100%; height: calc(100% - 28px); background: #fff; }
  .mark { position: fixed; left: 0; right: 0; bottom: 0; height: 28px; display: flex;
          align-items: center; justify-content: center; color: #D5E3DB; font: 12px Arial, sans-serif;
          background: #114B36; user-select: none; pointer-events: none; }
</style>
</head>
<body>
<iframe class="frame" id="sco" src="${escapeHtml(input.baseUrl + '/files/' + input.launchUrl)}" title="Contenu SCORM"></iframe>
<div class="mark">${escapeHtml(input.watermark)}</div>
<script>
(function () {
  var state = {};
  var pending = false;
  var BASE = ${JSON.stringify(input.baseUrl)};
  function callRuntime(body) {
    return fetch(BASE + '/runtime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': ${JSON.stringify(input.csrfToken)} },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    }).then(function (response) { return response.json(); });
  }
  callRuntime({ method: 'get' }).then(function (result) {
    for (var key in (result.runtime || {})) state[key] = result.runtime[key];
  });
  function commit() {
    if (pending) return;
    pending = true;
    setTimeout(function () {
      pending = false;
      callRuntime({ method: 'commit', runtime: state });
    }, 400);
  }
  window[${JSON.stringify(api)}] = {
    LMSInitialize: function () { return 'true'; },
    LMSFinish: function () { callRuntime({ method: 'commit', runtime: state }); return 'true'; },
    LMSGetValue: function (key) { return state[key] === undefined ? '' : state[key]; },
    LMSSetValue: function (key, value) {
      state[key] = String(value);
      // Le statut vu de 2004 s'écrit dans la clé commune du modèle de la plateforme.
      if (key === ${JSON.stringify(statusKey)}) state['cmi.core.lesson_status'] = String(value);
      commit();
      return 'true';
    },
    LMSCommit: function () { callRuntime({ method: 'commit', runtime: state }); return 'true'; },
    LMSGetLastError: function () { return '0'; },
    LMSGetErrorString: function () { return 'No error'; },
    LMSGetDiagnostic: function () { return ''; }
  };
})();
</script>
</body>
</html>`;
}
