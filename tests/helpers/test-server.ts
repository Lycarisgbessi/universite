import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../server/app.ts';
import { connectDatabase, type Database } from '../../server/db/index.ts';
import type { Db } from '../../server/db/client.ts';
import { resetSettingsCache } from '../../server/db/settings.ts';

let database: Database | null = null;

export async function getTestDb(): Promise<Db> {
  if (!database) {
    database = await connectDatabase();
  }
  return database.db;
}

/** Remet la base à vide entre deux tests (les migrations sont conservées). */
export async function resetDatabase(): Promise<void> {
  // Les réglages sont lus avec un cache court : il ne doit pas survivre à la remise à vide.
  resetSettingsCache();
  const db = await getTestDb();
  const tables = await db.many<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
  );
  if (tables.length === 0) return;
  await db.execute(`TRUNCATE TABLE ${tables.map((row) => `"${row.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

export interface TestResponse {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
  text: string;
}

export interface RequestOptions {
  /** Données JSON (ou formulaire multipart) à envoyer. */
  body?: unknown;
  headers?: Record<string, string>;
  /** N'envoie pas le jeton CSRF (pour vérifier qu'il est exigé). */
  noCsrf?: boolean;
  /** Corps brut, envoyé tel quel : le type de contenu vient de « headers ». */
  raw?: string;
}

/** Corps d'une réponse, typé comme ce que l'API est censée renvoyer (à vérifier par les assertions). */
export function bodyAs<T>(response: TestResponse): T {
  return response.body as T;
}

/** Client HTTP qui conserve le cookie de session et le jeton CSRF, comme le ferait un navigateur. */
export class TestClient {
  private readonly baseUrl: string;
  private cookie: string | null = null;
  csrfToken: string | null = null;
  extraHeaders: Record<string, string> = {};

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async request(method: string, path: string, options: RequestOptions = {}): Promise<TestResponse> {
    const headers: Record<string, string> = { ...this.extraHeaders, ...(options.headers ?? {}) };
    // Comme l'interface du site : toute requête qui modifie des données est envoyée en JSON,
    // même sans contenu (une requête sans type de contenu est refusée par le serveur).
    const modifiesData = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    const data = options.body;
    const isMultipart = data instanceof FormData;
    if (options.raw === undefined && !isMultipart && (data !== undefined || modifiesData)) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.cookie) headers.Cookie = this.cookie;
    if (this.csrfToken && !options.noCsrf && modifiesData) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    const payload: BodyInit | undefined =
      options.raw !== undefined
        ? options.raw
        : data !== undefined
          ? isMultipart
            ? data
            : JSON.stringify(data)
          : modifiesData
            ? '{}'
            : undefined;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: payload,
      redirect: 'manual',
    });
    const text = await response.text();
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const cookie of setCookies) {
      const [pair] = cookie.split(';');
      if (pair && pair.startsWith('valmont_session=') && pair.length > 'valmont_session='.length) {
        this.cookie = pair;
      }
    }
    if (setCookies.some((cookie) => cookie.startsWith('valmont_session=;'))) {
      this.cookie = null;
      this.csrfToken = null;
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = { raw: text };
    }
    // L'ouverture de session renvoie le jeton CSRF que le navigateur garderait en mémoire.
    // (Une réponse peut n'être qu'un « null » JSON.)
    if (typeof body?.csrfToken === 'string') {
      this.csrfToken = body.csrfToken;
    }
    return { status: response.status, body, headers: response.headers, text };
  }

  get(path: string, options?: { headers?: Record<string, string> }): Promise<TestResponse> {
    return this.request('GET', path, options);
  }

  post(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<TestResponse> {
    return this.request('POST', path, { ...options, body });
  }

  patch(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<TestResponse> {
    return this.request('PATCH', path, { ...options, body });
  }

  put(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<TestResponse> {
    return this.request('PUT', path, { ...options, body });
  }

  delete(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<TestResponse> {
    return this.request('DELETE', path, { ...options, body });
  }

  get sessionCookie(): string | null {
    return this.cookie;
  }

  /** Pose une session déjà ouverte (créée directement en base), sans passer par la connexion. */
  adoptSession(cookie: string, csrfToken: string): void {
    this.cookie = cookie;
    this.csrfToken = csrfToken;
  }

  /** Ouvre une nouvelle session indépendante en gardant la même adresse de serveur. */
  fork(): TestClient {
    return new TestClient(this.baseUrl);
  }
}

export interface TestServer {
  client: TestClient;
  db: Db;
  url: string;
  close(): Promise<void>;
}

/** Démarre une application neuve sur un port libre (limiteurs et état entièrement remis à zéro). */
export async function startTestServer(): Promise<TestServer> {
  const db = await getTestDb();
  const app = createApp({ db });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    client: new TestClient(`http://127.0.0.1:${port}`),
    db,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Mot de passe des comptes de test : il respecte la politique (12 caractères, familles, non courant). */
const TEST_PASSWORD_PARTS = ['Valmont', 'Test', '2026a'] as const;
export const TEST_PASSWORD = `${TEST_PASSWORD_PARTS[0]}!${TEST_PASSWORD_PARTS[1]}#${TEST_PASSWORD_PARTS[2]}`;
