import apiClient from '@/shared/api/client';
import { applySummary } from '../model/summaryCache';
import type { ReportPhoto } from '../types';

/** Фото, которое сервер не сохранил: оно такое же, как уже загруженное. */
export interface SkippedPhoto {
  name: string;
  duplicate_of: string;
}

/** Per-request overrides shared across photo endpoints (mirrors `reportApi`). */
type PhotoRequestConfig = { background?: boolean; silent?: boolean };

/**
 * Body shape accepted by `PATCH /api/reports/:reportId/photos/:photoId`.
 * Mirrors the server `photoPatchSchema` — at least one
 * of `caption` / `position` must be present; an empty body is rejected with
 * HTTP 400 (`empty_patch_body`).
 *
 * - `caption`: `null` clears the caption; a string up to 200 NFC code points
 * sets a new caption. Longer strings are rejected by the server with
 * `caption_too_long_200`.
 * - `position`: integer in `[1, 20]`. The server runs the transactional
 * reorder algorithm so the set of positions for the report remains
 * `{1, …, k}` after every successful PATCH.
 */
export interface PhotoPatch {
  caption?: string | null;
  position?: number;
}

/**
 * Subset of the PATCH success body we consume on the client: the id plus the
 * caption/position fields, since the blob URL is owned locally and does not
 * need refreshing on metadata-only updates.
 */
interface PhotoPatchServerResponse {
  id: string;
  caption: string | null;
  position: number;
  sequence_number?: number;
}

/**
 * Уже скачанные фото: файл фото после загрузки не меняется, поэтому повторно
 * его не скачиваем (раньше при каждом обновлении списка тянулись все фото).
 */
const blobUrls = new Map<string, Promise<string>>();

function cachedBlobUrl(reportId: string, photoId: string): Promise<string> {
  let url = blobUrls.get(photoId);
  if (!url) {
    url = photoService.getPhotoBlobUrl(reportId, photoId);
    blobUrls.set(photoId, url);
    // Неудачная загрузка не должна застрять в кэше.
    url.catch(() => blobUrls.delete(photoId));
  }
  return url;
}

export const photoService = {
  async getPhotos(reportId: string): Promise<ReportPhoto[]> {
    const response = await apiClient.get<{
      photos: Array<{
        id: string;
        url: string;
        file_path?: string;
        sequence_number?: number;
        caption?: string | null;
        position?: number;
      }>;
    }>(`/reports/${reportId}/photos`);

    // Load the image blob for each photo (auth required). The server returns
    // photos in display order (`position` ASC); the order is preserved as-is.
    const photos = await Promise.all(
      response.data.photos.map(async (photo) => {
        const blobUrl = await cachedBlobUrl(reportId, photo.id);
        return {
          id: photo.id,
          url: blobUrl,
          file_path: photo.file_path,
          sequence_number: photo.sequence_number,
          caption: photo.caption,
          position: photo.position,
        };
      }),
    );

    return photos;
  },

  async getPhotoBlobUrl(reportId: string, photoId: string): Promise<string> {
    const response = await apiClient.get(`/reports/${reportId}/photos/${photoId}/file`, {
      responseType: 'blob',
    });
    return URL.createObjectURL(response.data as Blob);
  },

  async uploadPhotos(
    reportId: string,
    files: File[],
    config?: PhotoRequestConfig,
  ): Promise<{ photos: ReportPhoto[]; skipped: SkippedPhoto[] }> {
    const formData = new FormData();
    files.forEach((file) => {
      formData.append('photos', file);
    });

    const response = await apiClient.post<{
      photos: Array<{
        id: string;
        file_path: string;
        sequence_number?: number;
        file_index: number;
      }>;
      skipped?: SkippedPhoto[];
    }>(`/reports/${reportId}/photos`, formData, {
      ...config,
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    applySummary(reportId, response.data);

    // Повторы сервер пропускает, поэтому файл сопоставляется по `file_index`.
    const photos = response.data.photos.map((photo) => ({
      id: photo.id,
      url: URL.createObjectURL(files[photo.file_index]),
      file_path: photo.file_path,
      sequence_number: photo.sequence_number,
    }));
    return { photos, skipped: response.data.skipped ?? [] };
  },

  async deletePhoto(reportId: string, photoId: string, config?: PhotoRequestConfig): Promise<void> {
    const response = await apiClient.delete(`/reports/${reportId}/photos/${photoId}`, config);
    applySummary(reportId, response.data);
    blobUrls.delete(photoId);
  },

  /**
   * `PATCH /api/reports/:reportId/photos/:photoId` — updates a Photo_Asset's
   * caption and/or display position. At least one of `caption` / `position`
   * must be present; the server runs the transactional
   * reorder for position updates so the set of positions for the report
   * remains `{1, …, k}` after every successful patch. On any failure
   * (`400`, `404`, `500`) the server's transaction is rolled back byte-for-byte
   * and this method rejects with the original `AxiosError` for the caller to
   * handle (e.g. optimistic-update rollback in PhotoUploader).
   */
  async patchPhoto(
    reportId: string,
    photoId: string,
    patch: PhotoPatch,
    config?: PhotoRequestConfig,
  ): Promise<PhotoPatchServerResponse> {
    const response = await apiClient.patch<PhotoPatchServerResponse>(
      `/reports/${reportId}/photos/${photoId}`,
      patch,
      config,
    );
    applySummary(reportId, response.data);
    return response.data;
  },
};
