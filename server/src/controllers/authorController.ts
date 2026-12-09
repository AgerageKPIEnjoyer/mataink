// Author cabinet endpoints (ТЗ 4.1.2-11 .. 4.1.2-13, 4.1.3-10 .. 4.1.3-15, 4.1.4-09, 4.1.4-10). Mounted under
// /api/author.
// Every route needs a reader with an author profile; the one exception is the activation itself.
import { tmpdir } from 'node:os'
import { Router } from 'express'
import type { Request, RequestHandler, Response } from 'express'
import {
  ARCHIVE_MAX_BYTES,
  authorProfileSchema,
  comicFieldsSchema,
  COVER_MAX_BYTES,
  episodeFieldsSchema,
  episodePatchSchema,
  financeQuerySchema,
  MEDIA_MESSAGES,
  PAGE_MAX_BYTES,
  PREVIEW_MAX_BYTES,
} from '@mataink/shared'
import { unauthorizedError, validationError } from '../errors.js'
import { requireRole } from '../middleware/auth.js'
import type { Logger } from '../logger.js'
import type { MultipartSpec, ParsedForm } from '../middleware/multipart.js'
import { readUpload } from '../middleware/uploadAudit.js'
import type { UploadKind } from '../middleware/uploadAudit.js'
import type { createRateLimiters } from '../middleware/rateLimit.js'
import type { CatalogService } from '../services/catalogService.js'
import type { ModerationService } from '../services/moderationService.js'
import type { SecurityService } from '../services/securityService.js'
import type { TransactionService } from '../services/transactionService.js'
import { parseInput } from '../validation/parse.js'
import { parseId } from './params.js'

export interface AuthorControllerDependencies {
  security: SecurityService
  catalog: CatalogService
  moderation: ModerationService
  transactions: TransactionService
  requireAuth: RequestHandler
  requireAuthor: RequestHandler
  rateLimiters: ReturnType<typeof createRateLimiters>
  logger: Logger
  /** Where uploaded archives wait while they are checked. Always the system's temporary directory outside tests. */
  uploadTmpDir?: string
}

function userOf(req: Request): { userId: number; role: 'reader' | 'moderator' } {
  if (!req.auth) {
    throw unauthorizedError()
  }
  return req.auth
}

/** The JSON document of a project from the field "data" of a form. */
function readComicFields(form: ParsedForm) {
  let document: unknown
  try {
    document = JSON.parse(form.fields.data ?? '')
  } catch {
    throw validationError({ data: 'Некоректні дані форми' })
  }
  return parseInput(comicFieldsSchema, document)
}

export function createAuthorController({
  security,
  catalog,
  moderation,
  transactions,
  requireAuth,
  requireAuthor,
  rateLimiters,
  logger,
  uploadTmpDir = tmpdir(),
}: AuthorControllerDependencies): Router {
  const router = Router()

  const comicForm = (coverRequired: boolean): MultipartSpec => ({
    fields: ['data'],
    file: {
      name: 'cover',
      maxBytes: COVER_MAX_BYTES,
      storage: 'memory',
      required: coverRequired,
      tooLargeMessage: MEDIA_MESSAGES.coverTooLarge,
    },
    tmpDir: uploadTmpDir,
  })
  const imageForm = (name: string, maxBytes: number, tooLargeMessage: string): MultipartSpec => ({
    fields: [],
    file: { name, maxBytes, storage: 'memory', required: true, tooLargeMessage },
    tmpDir: uploadTmpDir,
  })
  const archiveForm: MultipartSpec = {
    fields: [],
    file: {
      name: 'archive',
      maxBytes: ARCHIVE_MAX_BYTES,
      storage: 'disk',
      required: true,
      tooLargeMessage: MEDIA_MESSAGES.archiveTooLarge,
    },
    tmpDir: uploadTmpDir,
  }

  /** Reads a form, hands it to `work`, and removes its temporary file whatever happens. A refusal to read it is logged. */
  async function withForm<T>(
    req: Request,
    spec: MultipartSpec,
    upload: { userId: number; kind: UploadKind },
    work: (form: ParsedForm) => Promise<T>,
  ): Promise<T> {
    const form = await readUpload(logger, req, spec, upload.userId, upload.kind)
    try {
      return await work(form)
    } finally {
      await form.dispose()
    }
  }

  // Titles, links of pages and personal data of the author: not for shared caches.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  // --- Becoming an author ------------------------------------------------------------------------------------

  router.post('/activate', requireAuth, requireRole('reader'), rateLimiters.write, async (req, res) => {
    const { userId, role } = userOf(req)
    res.json(await security.activateAuthor(userId, role))
  })

  // Everything below needs an author profile.
  router.use(requireAuth, requireRole('reader'), requireAuthor)

  // --- Statistics, sales and the public profile --------------------------------------------------------------

  router.get('/stats', rateLimiters.read, async (req, res) => {
    res.json(await catalog.authorStats(userOf(req).userId))
  })

  router.get('/finance', rateLimiters.read, async (req, res) => {
    const query = parseInput(financeQuerySchema, req.query)
    res.json(await transactions.authorFinance(userOf(req).userId, query))
  })

  router.get('/profile', rateLimiters.read, async (req, res) => {
    res.json(await security.getAuthorProfile(userOf(req).userId))
  })

  router.patch('/profile', rateLimiters.write, async (req, res) => {
    const changes = parseInput(authorProfileSchema, req.body)
    res.json(await security.updateAuthorProfile(userOf(req).userId, changes))
  })

  // --- Projects ----------------------------------------------------------------------------------------------

  router.get('/comics', rateLimiters.read, async (req, res) => {
    res.json(await catalog.listMine(userOf(req).userId))
  })

  router.get('/comics/:id', rateLimiters.read, async (req, res) => {
    res.json(await catalog.getOwnComic(userOf(req).userId, parseId(req.params.id)))
  })

  router.post('/comics', rateLimiters.upload, async (req, res) => {
    const { userId } = userOf(req)
    const id = await withForm(req, comicForm(true), { userId, kind: 'cover' }, (form) => {
      const fields = readComicFields(form)
      if (form.file?.kind !== 'memory') {
        throw validationError({ cover: MEDIA_MESSAGES.fileRequired })
      }
      return catalog.createComic(userId, fields, form.file.bytes)
    })
    res.status(201).json({ id })
  })

  router.patch('/comics/:id', rateLimiters.upload, async (req, res) => {
    const { userId } = userOf(req)
    const comicId = parseId(req.params.id)
    await withForm(req, comicForm(false), { userId, kind: 'cover' }, (form) => {
      const fields = readComicFields(form)
      return catalog.updateComic(userId, comicId, fields, form.file?.kind === 'memory' ? form.file.bytes : null)
    })
    res.status(204).end()
  })

  router.delete('/comics/:id', rateLimiters.write, async (req, res) => {
    res.json(await catalog.deleteComic(userOf(req).userId, parseId(req.params.id)))
  })

  // --- Episodes ----------------------------------------------------------------------------------------------

  router.post('/comics/:comicId/episodes', rateLimiters.write, async (req, res) => {
    const input = parseInput(episodeFieldsSchema, req.body)
    const created = await catalog.createEpisode(userOf(req).userId, parseId(req.params.comicId), {
      title: input.title,
      accessType: input.accessType,
      price: input.price ?? null,
      publishAt: input.publishAt ?? null,
    })
    res.status(201).json(created)
  })

  router.get('/episodes/:id', rateLimiters.read, async (req, res) => {
    res.json(await catalog.getEpisode(userOf(req).userId, parseId(req.params.id)))
  })

  router.patch('/episodes/:id', rateLimiters.write, async (req, res) => {
    const patch = parseInput(episodePatchSchema, req.body)
    await catalog.updateEpisode(userOf(req).userId, parseId(req.params.id), patch)
    res.status(204).end()
  })

  router.delete('/episodes/:id', rateLimiters.write, async (req, res) => {
    res.json(await catalog.deleteEpisode(userOf(req).userId, parseId(req.params.id)))
  })

  router.post('/episodes/:id/restore', rateLimiters.write, async (req, res) => {
    res.json(await catalog.restoreEpisode(userOf(req).userId, parseId(req.params.id)))
  })

  router.post('/episodes/:id/submit',rateLimiters.write, async (req, res) => {
    res.json(await moderation.submitEpisode(userOf(req).userId, parseId(req.params.id)))
  })

  // --- Pictures of an episode --------------------------------------------------------------------------------
  // The state of the episode is checked BEFORE the body is read, so an upload that cannot succeed costs nothing.

  router.put('/episodes/:id/preview', rateLimiters.upload, async (req, res) => {
    const { userId } = userOf(req)
    const episodeId = parseId(req.params.id)
    await catalog.checkUploadTarget(userId, episodeId)
    await withForm(req, imageForm('preview', PREVIEW_MAX_BYTES, MEDIA_MESSAGES.previewTooLarge), { userId, kind: 'preview' }, (form) =>
      catalog.setPreview(userId, episodeId, (form.file as { bytes: Buffer }).bytes),
    )
    res.status(204).end()
  })

  router.post('/episodes/:id/pages', rateLimiters.upload, async (req: Request, res: Response) => {
    const { userId } = userOf(req)
    const episodeId = parseId(req.params.id)
    await catalog.checkUploadTarget(userId, episodeId)
    const uploaded = await withForm(req, imageForm('image', PAGE_MAX_BYTES, MEDIA_MESSAGES.pageTooLarge), { userId, kind: 'page' }, (form) =>
      catalog.appendPage(userId, episodeId, (form.file as { bytes: Buffer }).bytes),
    )
    res.status(201).json(uploaded)
  })

  router.post('/episodes/:id/archive', rateLimiters.upload, async (req, res) => {
    const { userId } = userOf(req)
    const episodeId = parseId(req.params.id)
    await catalog.checkUploadTarget(userId, episodeId)
    const pages = await withForm(req, archiveForm, { userId, kind: 'archive' }, (form) =>
      catalog.replaceFromArchive(userId, episodeId, (form.file as { path: string }).path),
    )
    res.json(pages)
  })

  router.delete('/episodes/:id/pages/:pageId', rateLimiters.write, async (req, res) => {
    await catalog.deletePage(userOf(req).userId, parseId(req.params.id), parseId(req.params.pageId))
    res.status(204).end()
  })

  router.delete('/episodes/:id/pages', rateLimiters.write, async (req, res) => {
    await catalog.deleteAllPages(userOf(req).userId, parseId(req.params.id))
    res.status(204).end()
  })

  return router
}
