import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { systemDataHome } from '../config.ts';
import { logger } from '../logger.ts';

export interface EmbeddedDatabaseOptions {
  dataDir: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export interface EmbeddedDatabase {
  url: string;
  port: number;
  dataDir: string;
  stop(): Promise<void>;
}

type BinaryName = 'initdb' | 'postgres' | 'pg_ctl';

interface PostgresBinaries {
  binDir: string;
  version: string;
  exe(name: BinaryName): string;
}

interface PostmasterState {
  pid: number;
  port: number;
}

/** Trace laissée à côté des données : permet de reconnaître un serveur orphelin. */
interface OwnerRecord {
  postgresPid: number;
  ownerPid: number;
  startedAt: string;
}

interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

const EXE = process.platform === 'win32' ? '.exe' : '';
const INITDB_TIMEOUT_MS = 180_000;
const READY_TIMEOUT_MS = 90_000;
const STOP_TIMEOUT_SECONDS = 30;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const isAsciiPath = (value: string): boolean => /^[\u0020-\u007e]*$/.test(value);

/**
 * Sous Windows, PostgreSQL convertit ses chemins en UTF-8 via l'API ANSI : tout accent
 * (par ex. « université-valmont ») rend le démarrage impossible. Un tel chemin est remplacé
 * par un équivalent à la racine du disque.
 */
export function asciiSafePath(preferred: string): string {
  if (process.platform !== 'win32' || isAsciiPath(preferred)) return preferred;
  return path.join(path.parse(preferred).root, 'universite-valmont', path.basename(preferred));
}

export function isPortFree(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once('error', () => resolve(false));
    tester.listen({ port, host }, () => {
      tester.close(() => resolve(true));
    });
  });
}

export async function findFreePort(preferred: number, host = '127.0.0.1'): Promise<number> {
  if (await isPortFree(preferred, host)) return preferred;
  for (let candidate = preferred + 1; candidate < preferred + 50; candidate += 1) {
    if (await isPortFree(candidate, host)) return candidate;
  }
  throw new Error('Aucun port libre trouvé pour la base de données embarquée.');
}

function readJsonFile<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function tail(text: string, maxChars = 2000): string {
  const trimmed = text.trim();
  return trimmed.length > maxChars ? `…${trimmed.slice(-maxChars)}` : trimmed;
}

/** Variables d'environnement isolées : les réglages d'un PostgreSQL installé sur la machine n'interfèrent pas. */
function childEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('PG') && value !== undefined) env[key] = value;
  }
  return { ...env, LC_MESSAGES: 'C', PGCLIENTENCODING: 'UTF8' };
}

function windowsTool(name: 'tasklist' | 'taskkill'): string {
  return path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', `${name}.exe`);
}

function runCommand(file: string, args: string[], options: { cwd: string; timeoutMs: number }): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: childEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(`Commande trop lente (plus de ${Math.round(options.timeoutMs / 1000)} s) : ${path.basename(file)}`),
      );
    }, options.timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Vérifie que le processus correspond bien à PostgreSQL (évite de confondre avec un numéro réutilisé). */
function isPostgresProcess(pid: number): boolean {
  if (!processExists(pid)) return false;
  if (process.platform === 'win32') {
    const result = spawnSync(windowsTool('tasklist'), ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const image = (result.stdout ?? '').split(',')[0]?.replaceAll('"', '').trim().toLowerCase();
    return image === 'postgres.exe';
  }
  const result = spawnSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' });
  return (result.stdout ?? '').trim().split(/\s+/)[0]?.endsWith('postgres') === true;
}

function forceKill(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync(windowsTool('taskkill'), ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Déjà arrêté.
    }
  }
}

function postmasterPidFile(dataDir: string): string {
  return path.join(dataDir, 'postmaster.pid');
}

function ownerFile(dataDir: string): string {
  return `${dataDir}.owner.json`;
}

/** Lit le fichier de verrou écrit par PostgreSQL : première ligne = numéro du processus, quatrième = port. */
function readPostmasterState(dataDir: string): PostmasterState | null {
  if (!fs.existsSync(postmasterPidFile(dataDir))) return null;
  const lines = fs.readFileSync(postmasterPidFile(dataDir), 'utf8').split(/\r?\n/);
  const pid = Number(lines[0]);
  if (!Number.isInteger(pid) || pid <= 0) return { pid: 0, port: 0 };
  return { pid, port: Number(lines[3]) || 0 };
}

function platformPackage(): string {
  const key = `${process.platform}/${process.arch}`;
  const packages: Record<string, string> = {
    'win32/x64': '@embedded-postgres/windows-x64',
    'linux/x64': '@embedded-postgres/linux-x64',
    'linux/arm64': '@embedded-postgres/linux-arm64',
    'linux/arm': '@embedded-postgres/linux-arm',
    'linux/ppc64': '@embedded-postgres/linux-ppc64',
    'darwin/x64': '@embedded-postgres/darwin-x64',
    'darwin/arm64': '@embedded-postgres/darwin-arm64',
  };
  const packageName = packages[key];
  if (!packageName) {
    throw new Error(
      `PostgreSQL embarqué indisponible pour ${key}. Utilisez un serveur PostgreSQL externe (DATABASE_URL).`,
    );
  }
  return packageName;
}

/**
 * Les exécutables sont publiés par un paquet npm propre à la plateforme. Si npm les a installés
 * dans un chemin accentué, ils sont copiés une seule fois dans un dossier sans accent.
 */
async function loadBinaries(): Promise<PostgresBinaries> {
  const paths = (await import(platformPackage())) as { initdb: string; postgres: string; pg_ctl: string };
  const sourceRoot = path.resolve(path.dirname(paths.postgres), '..');
  const version = readJsonFile<{ version: string }>(path.join(sourceRoot, '..', 'package.json'))?.version ?? 'inconnue';
  const installedDir = path.join(sourceRoot, 'bin');
  let binDir = installedDir;

  if (process.platform === 'win32' && !isAsciiPath(installedDir)) {
    const target = asciiSafePath(path.join(systemDataHome(), 'universite-valmont', 'pg-native', version));
    const stamp = path.join(target, 'valmont-source.json');
    const alreadyCopied =
      readJsonFile<{ source: string }>(stamp)?.source === sourceRoot &&
      fs.existsSync(path.join(target, 'bin', 'postgres.exe'));
    if (!alreadyCopied) {
      logger.info({ target }, 'Copie des exécutables PostgreSQL dans un dossier sans accent (une seule fois).');
      fs.rmSync(target, { recursive: true, force: true });
      await fs.promises.cp(sourceRoot, target, { recursive: true });
      fs.writeFileSync(stamp, JSON.stringify({ source: sourceRoot, version }));
    }
    binDir = path.join(target, 'bin');
  }

  const binaries: PostgresBinaries = {
    binDir,
    version,
    exe: (name) => path.join(binDir, `${name}${EXE}`),
  };
  for (const name of ['initdb', 'postgres', 'pg_ctl'] as const) {
    if (!fs.existsSync(binaries.exe(name))) {
      throw new Error(`Exécutable PostgreSQL introuvable (« ${name} »). Relancez « npm install ».`);
    }
  }
  return binaries;
}

function logPostgresLine(line: string): void {
  if (!line.trim()) return;
  // Message normal pendant le démarrage : la première sonde de connexion tombe parfois trop tôt.
  if (line.includes('the database system is starting up')) return;
  if (/\b(FATAL|PANIC|ERROR|WARNING)\b/.test(line)) {
    logger.warn({ component: 'postgres', message: line }, 'PostgreSQL embarqué');
  } else {
    logger.debug({ component: 'postgres', message: line }, 'PostgreSQL embarqué');
  }
}

function launchPostgres(binaries: PostgresBinaries, dataDir: string, port: number): ChildProcess {
  const child = spawn(
    binaries.exe('postgres'),
    [
      '-D',
      dataDir,
      '-p',
      String(port),
      // Boucle locale uniquement : la base n'est jamais exposée sur le réseau.
      '-c',
      'listen_addresses=127.0.0.1',
      '-c',
      'shared_buffers=64MB',
      '-c',
      'max_connections=50',
      '-c',
      'log_min_messages=warning',
    ],
    { cwd: binaries.binDir, env: childEnvironment(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    let pending = '';
    stream.on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';
      lines.forEach(logPostgresLine);
    });
  }
  return child;
}

async function initialiseCluster(binaries: PostgresBinaries, dataDir: string, user: string, password: string) {
  const passwordDir = fs.mkdtempSync(asciiSafePath(path.join(os.tmpdir(), 'valmont-pgpw-')));
  const passwordFile = path.join(passwordDir, 'password');
  try {
    fs.writeFileSync(passwordFile, `${password}\n`, { mode: 0o600 });
    const result = await runCommand(
      binaries.exe('initdb'),
      [
        `--pgdata=${dataDir}`,
        '--auth=scram-sha-256',
        `--username=${user}`,
        `--pwfile=${passwordFile}`,
        // UTF-8 et ordre de tri neutre : les accents français sont stockés sans dégradation.
        '--encoding=UTF8',
        '--locale=C',
      ],
      { cwd: binaries.binDir, timeoutMs: INITDB_TIMEOUT_MS },
    );
    if (result.code !== 0) {
      throw new Error(`Initialisation de PostgreSQL échouée :\n${tail(result.stderr || result.stdout)}`);
    }
  } finally {
    fs.rmSync(passwordDir, { recursive: true, force: true });
  }
}

async function canConnect(port: number, user: string, password: string): Promise<boolean> {
  const client = new pg.Client({
    host: '127.0.0.1',
    port,
    user,
    password,
    database: 'postgres',
    connectionTimeoutMillis: 2000,
  });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}

async function waitUntilReady(port: number, user: string, password: string, isStopped: () => boolean) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (isStopped()) throw new Error("Le serveur PostgreSQL embarqué s'est arrêté pendant son démarrage.");
    if (await canConnect(port, user, password)) return;
    await sleep(250);
  }
  throw new Error(`PostgreSQL embarqué non disponible après ${READY_TIMEOUT_MS / 1000} s.`);
}

async function stopPostmaster(binaries: PostgresBinaries, dataDir: string, pid: number): Promise<void> {
  if (pid <= 0 || !processExists(pid)) return;
  // « fast » : les connexions sont coupées, puis PostgreSQL s'arrête proprement (point de contrôle écrit).
  const result = await runCommand(
    binaries.exe('pg_ctl'),
    ['-D', dataDir, '-m', 'fast', '-w', '-t', String(STOP_TIMEOUT_SECONDS), 'stop'],
    { cwd: binaries.binDir, timeoutMs: (STOP_TIMEOUT_SECONDS + 15) * 1000 },
  );
  if (result.code === 0 || !processExists(pid)) return;
  logger.error(
    { pid, output: tail(result.stderr || result.stdout) },
    'Arrêt propre impossible : arrêt forcé de PostgreSQL.',
  );
  forceKill(pid);
  for (let attempt = 0; attempt < 40 && processExists(pid); attempt += 1) {
    await sleep(250);
  }
}

/**
 * Arrêt d'urgence, appelé en fin de processus même si l'application plante :
 * tente l'arrêt propre, puis coupe le processus si nécessaire.
 */
function stopPostmasterNow(binaries: PostgresBinaries, dataDir: string, pid: number): void {
  if (pid <= 0 || !processExists(pid)) return;
  spawnSync(binaries.exe('pg_ctl'), ['-D', dataDir, '-m', 'fast', '-w', '-t', '10', 'stop'], {
    cwd: binaries.binDir,
    env: childEnvironment(),
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
  if (processExists(pid)) forceKill(pid);
}

/**
 * S'assure qu'aucune autre instance n'utilise ce dossier de données. Un serveur resté actif
 * après un arrêt brutal de l'application est réutilisé (même port) ou arrêté proprement.
 */
async function claimDataDirectory(
  binaries: PostgresBinaries,
  dataDir: string,
  preferredPort: number,
): Promise<PostmasterState | null> {
  const state = readPostmasterState(dataDir);
  if (!state) return null;

  if (state.pid <= 0 || !isPostgresProcess(state.pid)) {
    fs.rmSync(postmasterPidFile(dataDir), { force: true });
    logger.warn({ dataDir }, 'Verrou périmé de PostgreSQL supprimé après un arrêt brutal.');
    return null;
  }

  const owner = readJsonFile<OwnerRecord>(ownerFile(dataDir));
  const isOrphan = !!owner && owner.postgresPid === state.pid && !processExists(owner.ownerPid);
  if (!isOrphan) {
    throw new Error(
      `Le dossier de données « ${dataDir} » est déjà utilisé par une autre instance de l'application ` +
        `(processus ${owner?.ownerPid ?? state.pid}). Fermez-la avant de relancer, ou indiquez un autre dossier (DATA_DIR).`,
    );
  }

  logger.warn({ pid: state.pid }, "Serveur PostgreSQL resté actif après un arrêt brutal de l'application.");
  if (state.port === preferredPort) return state;
  await stopPostmaster(binaries, dataDir, state.pid);
  return null;
}

class EmbeddedCluster implements EmbeddedDatabase {
  port: number;
  readonly dataDir: string;
  url: string;
  private readonly binaries: PostgresBinaries;
  private pid: number;
  /** Positionné quand l'arrêt est voulu, pour ne pas signaler l'arrêt comme une panne. */
  private shutdownExpected = false;
  private stopped = false;

  private constructor(fields: {
    binaries: PostgresBinaries;
    dataDir: string;
    port: number;
    pid: number;
    user: string;
    password: string;
    database: string;
  }) {
    this.binaries = fields.binaries;
    this.dataDir = fields.dataDir;
    this.port = fields.port;
    this.pid = fields.pid;
    this.url = this.connectionUrl(fields);
  }

  static async start(options: EmbeddedDatabaseOptions): Promise<EmbeddedCluster> {
    if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0) {
      throw new Error(
        'PostgreSQL embarqué ne peut pas démarrer avec le compte root. Utilisez une base externe (DATABASE_URL).',
      );
    }
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(options.database)) {
      throw new Error(`Nom de base de données invalide : « ${options.database} ».`);
    }

    const binaries = await loadBinaries();
    fs.mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    const dataDir = fs.realpathSync.native(path.resolve(options.dataDir));

    const orphan = await claimDataDirectory(binaries, dataDir, options.port);
    const cluster = new EmbeddedCluster({
      binaries,
      dataDir,
      port: orphan?.port ?? 0,
      pid: orphan?.pid ?? 0,
      user: options.user,
      password: options.password,
      database: options.database,
    });

    if (!orphan) {
      if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
        await initialiseCluster(binaries, dataDir, options.user, options.password);
      }
      cluster.port = await findFreePort(options.port);
      cluster.url = cluster.connectionUrl(options);
      const child = launchPostgres(binaries, dataDir, cluster.port);
      if (typeof child.pid !== 'number') {
        throw new Error("PostgreSQL embarqué n'a pas pu être lancé.");
      }
      cluster.pid = child.pid;
      let exited = false;
      child.once('exit', (code) => {
        exited = true;
        if (!cluster.shutdownExpected) {
          logger.warn({ pid: cluster.pid, code }, "Le serveur PostgreSQL embarqué s'est arrêté.");
        }
      });
      try {
        await waitUntilReady(cluster.port, options.user, options.password, () => exited);
      } catch (error) {
        cluster.shutdownExpected = true;
        await stopPostmaster(binaries, dataDir, cluster.pid);
        throw error;
      }
    }

    try {
      await cluster.prepare(options);
    } catch (error) {
      await cluster.stop();
      throw error;
    }
    activeClusters.add(cluster);
    return cluster;
  }

  private connectionUrl(fields: EmbeddedDatabaseOptions): string {
    const password = encodeURIComponent(fields.password);
    return `postgresql://${fields.user}:${password}@127.0.0.1:${this.port}/${fields.database}`;
  }

  /** Aligne le mot de passe du cluster sur le secret en cours et crée la base si elle manque. */
  private async prepare(options: EmbeddedDatabaseOptions): Promise<void> {
    const client = new pg.Client({
      host: '127.0.0.1',
      port: this.port,
      user: options.user,
      password: options.password,
      database: 'postgres',
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    try {
      await client.query(`ALTER ROLE "${options.user}" WITH PASSWORD '${options.password.replace(/'/g, "''")}'`);
      const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [options.database]);
      if (existing.rowCount === 0) {
        await client.query(`CREATE DATABASE "${options.database}"`);
      }
    } finally {
      await client.end();
    }
    fs.writeFileSync(
      ownerFile(this.dataDir),
      JSON.stringify({
        postgresPid: this.pid,
        ownerPid: process.pid,
        startedAt: new Date().toISOString(),
      } satisfies OwnerRecord),
    );
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.shutdownExpected = true;
    activeClusters.delete(this);
    await stopPostmaster(this.binaries, this.dataDir, this.pid);
    fs.rmSync(ownerFile(this.dataDir), { force: true });
  }

  /** Variante synchrone pour la fin du processus. */
  emergencyStop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.shutdownExpected = true;
    stopPostmasterNow(this.binaries, this.dataDir, this.pid);
    try {
      fs.rmSync(ownerFile(this.dataDir), { force: true });
    } catch {
      // Dossier déjà supprimé.
    }
  }
}

const activeClusters = new Set<EmbeddedCluster>();

process.once('exit', () => {
  for (const cluster of activeClusters) cluster.emergencyStop();
});

/**
 * Démarre un vrai cluster PostgreSQL dédié au projet, sans rien installer sur la machine.
 * Équivalent du PostgreSQL de production : mêmes requêtes, même driver.
 */
export async function startEmbeddedDatabase(options: EmbeddedDatabaseOptions): Promise<EmbeddedDatabase> {
  return EmbeddedCluster.start(options);
}

/** Supprime un dossier de données de test, en tolérant le temps de libération de Windows. */
export async function removeDataDir(dataDir: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(300);
    }
  }
}
