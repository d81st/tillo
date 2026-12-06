import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  badRequest,
  unsupportedMediaType,
} from '../../common/errors/httpError.js';
import { fileStore } from '../../shared/services/fileStore.js';
import { storageService } from '../../shared/services/storage.service.js';
import { PhotoDecodeError } from './reports.photo.compress.js';
import {
  isDuplicatePhoto,
  photoFingerprint,
} from './reports.photo.fingerprint.js';
import { PHOTO_MAX_PER_REPORT } from './reports.photo.js';
import {
  imagePipeline,
  type NormalizableMime,
  type NormalizedFormat,
  type NormalizedImage,
} from './reports.photo.pipeline.js';
import { reportRepository } from './reports.repository.js';
import type { PhotoPatch } from './reports.schema.js';
import { recomputeStatus } from './reports.status.js';

/** File extension and Content-Type for each format the image pipeline emits. */
const NORMALIZED_OUTPUT: Record<
  NormalizedFormat,
  { ext: string; mime: string }
> = {
  jpeg: { ext: '.jpg', mime: 'image/jpeg' },
  png: { ext: '.png', mime: 'image/png' },
};

interface NormalizedUpload {
  buffer: Buffer;
  filePath: string;
  byteSize: number;
  mimeType: string;
}

/**
 * Runs a multer upload through the image pipeline (rotate, strip EXIF, resize,
 * re-encode) and writes the result next to the original. On a decode failure the
 * temp file is removed and a 415 is raised, so no orphan file or row survives.
 */
async function normalizeUploadedPhoto(
  file: Express.Multer.File,
): Promise<NormalizedUpload> {
  const inputBuffer = await readFile(file.path);

  let result: NormalizedImage;
  try {
    result = await imagePipeline.normalize(
      inputBuffer,
      file.mimetype as NormalizableMime,
    );
  } catch (error) {
    await storageService.deleteFileAsync(file.path);
    if (error instanceof PhotoDecodeError) {
      throw unsupportedMediaType('photo_corrupt', { reason: 'corrupt' });
    }
    throw error;
  }

  const { ext, mime } = NORMALIZED_OUTPUT[result.format];
  const currentExt = path.extname(file.filename);
  const outFilename =
    currentExt.toLowerCase() === ext
      ? file.filename
      : `${path.basename(file.filename, currentExt)}${ext}`;

  const outPath = await fileStore.savePhoto(outFilename, result.buffer, mime);
  if (outPath !== file.path) {
    await storageService.deleteFileAsync(file.path);
  }

  return {
    buffer: result.buffer,
    filePath: outFilename,
    byteSize: result.bytes,
    mimeType: mime,
  };
}

/** Отпечаток картинки; при ошибке чтения `null` (проверка дублей пропускается). */
async function safeFingerprint(image: Buffer): Promise<string | null> {
  try {
    return await photoFingerprint(image);
  } catch {
    return null;
  }
}

/** Отпечаток уже загруженного фото (у старых фото его нет — считаем и сохраняем). */
async function storedFingerprint(photo: {
  id: string;
  filePath: string | null;
  fingerprint: string | null;
}): Promise<string | null> {
  if (photo.fingerprint) return photo.fingerprint;
  if (!photo.filePath) return null;
  const local = await fileStore.resolvePhotoPath(photo.filePath);
  if (!local) return null;
  const fp = await safeFingerprint(await readFile(local));
  if (fp) await reportRepository.setPhotoFingerprint(photo.id, fp);
  return fp;
}

export const reportPhotoService = {
  // ── Photos ──

  /**
   * Normalizes and stores a batch of photos. The batch is atomic: if any file
   * fails, rows and files already written are removed along with the temp files.
   * Фото, одинаковое с уже загруженным (или с другим в этой же пачке), не
   * сохраняется и возвращается в `skipped`.
   */
  async uploadPhotos(
    creatorId: string,
    reportId: string,
    files: Express.Multer.File[],
  ) {
    try {
      await reportRepository.getOwnedReport(reportId, creatorId);
    } catch (error) {
      // Чужое или удалённое заключение: присланные файлы не оставляем на диске.
      await Promise.all(
        files.map((file) => storageService.deleteFileAsync(file.path)),
      );
      throw error;
    }

    const existingPhotos =
      await reportRepository.listPhotosByReportId(reportId);

    if (existingPhotos.length + files.length > PHOTO_MAX_PER_REPORT) {
      await Promise.all(
        files.map((file) => storageService.deleteFileAsync(file.path)),
      );
      throw badRequest('photo_limit_reached', {
        max_photos: PHOTO_MAX_PER_REPORT,
        current_count: existingPhotos.length,
        uploaded_count: files.length,
      });
    }

    const savedPhotos = [];
    const skipped: { name: string; duplicate_of: string }[] = [];
    const inserted: { id: string; filePath: string }[] = [];
    try {
      const known: { fingerprint: string; label: string }[] = [];
      for (const photo of existingPhotos) {
        const fingerprint = await storedFingerprint(photo);
        if (fingerprint)
          known.push({ fingerprint, label: `фото №${photo.position}` });
      }
      for (const [index, file] of files.entries()) {
        const normalized = await normalizeUploadedPhoto(file);
        const fingerprint = await safeFingerprint(normalized.buffer);
        const same =
          fingerprint &&
          known.find((k) => isDuplicatePhoto(k.fingerprint, fingerprint));
        if (same) {
          await fileStore.deletePhoto(normalized.filePath);
          skipped.push({ name: file.originalname, duplicate_of: same.label });
          continue;
        }
        if (fingerprint) {
          known.push({ fingerprint, label: `«${file.originalname}»` });
        }
        const photo = await reportRepository.insertPhoto(reportId, {
          filePath: normalized.filePath,
          originalName: file.originalname,
          byteSize: normalized.byteSize,
          mimeType: normalized.mimeType,
          position: existingPhotos.length + savedPhotos.length + 1,
          fingerprint,
        });
        inserted.push({ id: photo.id, filePath: normalized.filePath });
        savedPhotos.push({
          id: photo.id,
          file_path: photo.filePath,
          original_name: file.originalname,
          sequence_number: photo.sequenceNumber,
          file_index: index,
        });
      }
    } catch (error) {
      await Promise.all([
        ...inserted.map(async (row) => {
          await reportRepository.deletePhoto(row.id, reportId);
          await fileStore.deletePhoto(row.filePath);
        }),
        ...files.map((file) => storageService.deleteFileAsync(file.path)),
      ]);
      throw error;
    }

    return {
      message: 'Photos uploaded',
      photos: savedPhotos,
      skipped,
      total_count: existingPhotos.length + savedPhotos.length,
      summary: await recomputeStatus(reportId, creatorId),
    };
  },

  /** Removes the row in a transaction, then unlinks the file. Idempotent. */
  async deletePhoto(creatorId: string, reportId: string, photoId: string) {
    await reportRepository.getOwnedReport(reportId, creatorId);

    const deleted = await reportRepository.deletePhotoTransactional(
      photoId,
      reportId,
    );

    if (deleted?.filePath) {
      await fileStore.deletePhoto(deleted.filePath);
    }
    return recomputeStatus(reportId, creatorId);
  },

  /** Updates caption and/or display position; a reorder is atomic. */
  async patchPhoto(
    photoId: string,
    reportId: string,
    creatorId: string,
    patch: PhotoPatch,
  ) {
    await reportRepository.getOwnedReport(reportId, creatorId);

    const updated = await reportRepository.patchPhotoTransactional(
      reportId,
      photoId,
      patch,
    );

    return {
      id: updated.id,
      caption: updated.caption,
      position: updated.position,
      sequence_number: updated.sequenceNumber,
      summary: await recomputeStatus(reportId, creatorId),
    };
  },

  async listPhotos(creatorId: string, reportId: string) {
    await reportRepository.getOwnedReport(reportId, creatorId);

    const photosList =
      await reportRepository.listPhotosByReportIdOrderedByPosition(reportId);

    return {
      photos: photosList.map((photo) => ({
        id: photo.id,
        file_path: photo.filePath,
        url: `/api/reports/${reportId}/photos/${photo.id}/file`,
        created_at: photo.createdAt,
        sequence_number: photo.sequenceNumber,
        caption: photo.caption,
        position: photo.position,
      })),
      count: photosList.length,
    };
  },

  async getPhotoFile(creatorId: string, reportId: string, photoId: string) {
    await reportRepository.getOwnedReport(reportId, creatorId);

    const photo = await reportRepository.getPhoto(photoId, reportId);
    if (!photo?.filePath) {
      throw badRequest('Photo not found');
    }

    const filePath = await fileStore.resolvePhotoPath(photo.filePath);
    if (!filePath) {
      throw badRequest('File not found');
    }

    return filePath;
  },
};
