import type { Request, Response, Router } from 'express';
import { optionalAuth } from '../auth/middleware.ts';
import type { Db } from '../db/client.ts';
import { UPLOAD_LIMITS } from '../lib/constants.ts';
import {
  toCohortDto,
  toProgramAdminDto,
  toProgramDto,
  type CohortRow,
  type ProgramRow,
  type ProgramTeacherRow,
} from '../lib/serializers.ts';
import { storePublicImage } from '../media/store.ts';
import { sniffFileType, uploadMiddleware, uploadedFile } from '../media/upload.ts';
import { badRequest, notFound } from '../errors.ts';
import { hasPermission } from '../../shared/permissions.ts';
import * as programs from '../db/repositories/programs.ts';
import { publicContext, requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import {
  CatalogQuerySchema,
  CohortCreateSchema,
  IdParams,
  ProgramCreateSchema,
  ProgramSlugParams,
  ProgramUpdateSchema,
  type CatalogQuery,
  type CohortCreateInput,
  type ProgramCreateInput,
  type ProgramUpdateInput,
} from '../schemas/programs.ts';
import { createProgram, updateProgram } from '../services/catalog.ts';
import { logAudit } from '../services/audit-log.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

interface ProgramExtras {
  teachers: ProgramTeacherRow[];
  nextCohort: CohortRow | null;
}

const NO_EXTRAS: ProgramExtras = { teachers: [], nextCohort: null };

/** Une rentrée dont la date de début est passée n'est plus proposée aux candidats. */
const isPast = (cohort: CohortRow): boolean =>
  new Date(cohort.start_date).toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10);

/** Charge, pour chaque formation, ses enseignants, sa prochaine rentrée et l'adresse de son visuel. */
async function loadExtras(db: Db, rows: ProgramRow[]): Promise<Map<number, ProgramExtras>> {
  const ids = rows.map((row) => row.id);
  const [teachers, cohorts] = await Promise.all([
    programs.teachersByProgram(db, ids),
    programs.nextCohortsByProgram(db, ids),
  ]);
  await programs.withImageUrls(db, rows);
  return new Map(
    rows.map((row) => [row.id, { teachers: teachers.get(row.id) ?? [], nextCohort: cohorts.get(row.id) ?? null }]),
  );
}

const canPreviewUnpublished = (user: Express.AuthUser | undefined): boolean =>
  !!user && hasPermission(user.role, 'catalog:manage');

const listCatalog: Handler = async (req, res) => {
  const { db } = publicContext(req, res);
  const query = validated<CatalogQuery>(req, 'query');
  const { rows, total } = await programs.listPrograms(db, {
    ...query,
    includeUnpublished: canPreviewUnpublished(req.authUser),
  });
  const extras = await loadExtras(db, rows);
  res.json({
    programs: rows.map((row) => toProgramDto(row, extras.get(row.id) ?? NO_EXTRAS)),
    total,
    page: query.page,
    limit: query.limit,
  });
};

const programDetail: Handler = async (req, res) => {
  const { db } = publicContext(req, res);
  const { slug } = validated<{ slug: string }>(req, 'params');
  const program = await programs.findProgramBySlug(db, slug);
  // Une formation non publiée n'existe pas pour le public : même réponse qu'une formation absente.
  if (!program || (!program.is_published && !canPreviewUnpublished(req.authUser))) {
    throw notFound('Formation introuvable.');
  }
  const [extras, modules, cohorts] = await Promise.all([
    loadExtras(db, [program]),
    programs.listModuleOutlines(db, program.id),
    programs.listCohorts(db, program.id),
  ]);
  res.json({
    program: toProgramDto(program, extras.get(program.id) ?? NO_EXTRAS),
    modules,
    upcomingCohorts: cohorts.filter((cohort) => !isPast(cohort)).map(toCohortDto),
  });
};

const catalogFacets: Handler = async (req, res) => {
  const { db } = publicContext(req, res);
  res.json(await programs.catalogFacets(db));
};

const listForAdmin: Handler = async (req, res) => {
  const { db } = requestContext(req, res);
  const rows = await programs.listAllPrograms(db);
  const extras = await loadExtras(db, rows);
  res.json({
    programs: rows.map((row) => toProgramAdminDto(row, extras.get(row.id) ?? NO_EXTRAS)),
  });
};

const create: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated<ProgramCreateInput>(req, 'body');
  const row = await createProgram(ctx.db, input, { id: ctx.userId, ip: ctx.ip });
  const extras = await loadExtras(ctx.db, [row]);
  res.status(201).json(toProgramAdminDto(row, extras.get(row.id) ?? NO_EXTRAS));
};

const update: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<ProgramUpdateInput>(req, 'body');
  const row = await updateProgram(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  const extras = await loadExtras(ctx.db, [row]);
  res.json(toProgramAdminDto(row, extras.get(row.id) ?? NO_EXTRAS));
};

const uploadImage: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  if (!(await programs.findProgram(ctx.db, id))) throw notFound('Formation introuvable.');

  const file = uploadedFile(req);
  const kind = await sniffFileType(file.buffer);
  if (kind !== 'jpg' && kind !== 'png' && kind !== 'webp') {
    throw badRequest('Format d’image non pris en charge : JPEG, PNG ou WebP attendu.');
  }
  const image = await storePublicImage(ctx.db, {
    buffer: file.buffer,
    ownerId: ctx.userId,
    originalName: file.originalName,
  });
  const row = await programs.updateProgramRow(ctx.db, id, { image_media_id: image.id });
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: 'program.image',
    targetType: 'program',
    targetId: id,
    details: { mediaId: image.id },
    ip: ctx.ip,
  });
  res.json({
    imageUrl: `/media/${image.storage_path.replace(/^public\//, '')}`,
    updatedAt: row?.updated_at.toISOString(),
  });
};

const createCohort: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const input = validated<CohortCreateInput>(req, 'body');
  const program = await programs.findProgram(ctx.db, id);
  if (!program) throw notFound('Formation introuvable.');
  if (input.applicationDeadline && input.applicationDeadline >= input.startDate) {
    throw badRequest('La date limite de candidature doit précéder le début de la rentrée.');
  }
  const cohort = await programs.insertCohort(ctx.db, id, input);
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: 'cohort.create',
    targetType: 'program',
    targetId: id,
    details: input,
    ip: ctx.ip,
  });
  res.status(201).json(toCohortDto(cohort));
};

const deleteCohort: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated<{ id: number }>(req, 'params');
  const cohort = await ctx.db.one<{ program_id: number }>('SELECT program_id FROM cohorts WHERE id = $1', [id]);
  if (!cohort || !(await programs.deleteCohort(ctx.db, cohort.program_id, id))) throw notFound('Rentrée introuvable.');
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: 'cohort.delete',
    targetType: 'cohort',
    targetId: id,
    ip: ctx.ip,
  });
  res.json({ ok: true });
};

export function programRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/programs',
      summary: 'Catalogue des formations, avec filtres et recherche',
      tags: ['Catalogue'],
      auth: 'public',
      guard: [optionalAuth],
      query: CatalogQuerySchema,
      handler: listCatalog,
    },
    {
      method: 'get',
      path: '/api/catalog/facets',
      summary: 'Valeurs proposées par les filtres du catalogue',
      tags: ['Catalogue'],
      auth: 'public',
      handler: catalogFacets,
    },
    {
      method: 'get',
      path: '/api/programs/:slug',
      summary: 'Détail d’une formation : programme, enseignants, rentrées',
      tags: ['Catalogue'],
      auth: 'public',
      guard: [optionalAuth],
      params: ProgramSlugParams,
      handler: programDetail,
    },
    {
      method: 'get',
      path: '/api/admin/programs',
      summary: 'Toutes les formations, brouillons compris (administration)',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'catalog:manage',
      handler: listForAdmin,
    },
    {
      method: 'post',
      path: '/api/admin/programs',
      summary: 'Créer une formation (en brouillon)',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'catalog:manage',
      body: ProgramCreateSchema,
      handler: create,
    },
    {
      method: 'patch',
      path: '/api/admin/programs/:id',
      summary: 'Modifier une formation (prix, contenu, publication, enseignants)',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'catalog:manage',
      params: IdParams,
      body: ProgramUpdateSchema,
      handler: update,
    },
    {
      method: 'post',
      path: '/api/admin/programs/:id/image',
      summary: 'Remplacer le visuel d’une formation (JPEG, PNG, WebP ; 5 Mo maximum)',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'catalog:manage',
      params: IdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.programImage, 'image')],
      handler: uploadImage,
    },
    {
      method: 'post',
      path: '/api/admin/programs/:id/cohorts',
      summary: 'Planifier une rentrée',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'catalog:manage',
      params: IdParams,
      body: CohortCreateSchema,
      handler: createCohort,
    },
    {
      method: 'delete',
      path: '/api/admin/cohorts/:id',
      summary: 'Supprimer une rentrée',
      tags: ['Administration'],
      auth: 'permission',
      permission: 'catalog:manage',
      params: IdParams,
      handler: deleteCohort,
    },
  ];
}

export function mountProgramRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, programRouteSpecs(), records);
}
