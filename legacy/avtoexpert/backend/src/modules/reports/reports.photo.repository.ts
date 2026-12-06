import { and, asc, count, eq, gt, gte, lt, lte, ne, sql } from 'drizzle-orm';
import { badRequest, notFound } from '../../common/errors/httpError.js';
import { db } from '../../db/index.js';
import { photos } from '../../db/schema.js';

export const reportPhotoRepository = {
  // Photos

  /** Photo rows in immutable upload order (`sequence_number`). */
  async listPhotosByReportId(reportId: string) {
    return db
      .select()
      .from(photos)
      .where(eq(photos.reportId, reportId))
      .orderBy(asc(photos.sequenceNumber));
  },

  /** Photo rows in user-controlled display order (`position`), as shown in the UI and the document. */
  async listPhotosByReportIdOrderedByPosition(reportId: string) {
    return db
      .select()
      .from(photos)
      .where(eq(photos.reportId, reportId))
      .orderBy(asc(photos.position));
  },

  /**
   * Inserts a photo row. `sequence_number` is allocated as `MAX + 1` within the
   * report (guarded by the unique index); `position` is supplied by the service,
   * which also enforces the per-report limit.
   */
  async insertPhoto(
    reportId: string,
    data: {
      filePath: string;
      originalName: string;
      byteSize: number;
      mimeType: string;
      position: number;
      fingerprint: string | null;
    },
  ) {
    const nextSequenceNumber = sql<number>`(SELECT COALESCE(MAX(${photos.sequenceNumber}), 0) + 1 FROM ${photos} WHERE ${photos.reportId} = ${reportId})`;

    const [photo] = await db
      .insert(photos)
      .values({
        reportId,
        filePath: data.filePath,
        originalName: data.originalName,
        byteSize: data.byteSize,
        mimeType: data.mimeType,
        fingerprint: data.fingerprint,
        sequenceNumber: nextSequenceNumber,
        position: data.position,
      })
      .returning();
    return photo;
  },

  async setPhotoFingerprint(photoId: string, fingerprint: string) {
    await db.update(photos).set({ fingerprint }).where(eq(photos.id, photoId));
  },

  async getPhoto(photoId: string, reportId: string) {
    const [photo] = await db
      .select()
      .from(photos)
      .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)))
      .limit(1);
    return photo ?? null;
  },

  async deletePhoto(photoId: string, reportId: string) {
    await db
      .delete(photos)
      .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)));
  },

  // Transactional photo delete: looks up the Photo_Asset and removes
  // its metadata row inside a single DB transaction, returning the deleted
  // row's `filePath` so the service can unlink the file *after* commit (DB is
  // the source of truth even if the filesystem call later fails). Idempotent:
  // returns `null` when no matching row exists, so a repeated delete is a no-op.
  async deletePhotoTransactional(photoId: string, reportId: string) {
    return db.transaction(async (tx) => {
      const [photo] = await tx
        .select()
        .from(photos)
        .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)))
        .limit(1);

      if (!photo) {
        return null;
      }

      await tx
        .delete(photos)
        .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)));

      return { filePath: photo.filePath };
    });
  },

  // Transactional photo patch. Loads the photo row
  // scoped to `(id, report_id)` so a missing row or a URL/report mismatch both
  // surface as the same 404. When
  // `patch.position` is set, validates it against `k = count(*) FROM photos
  // WHERE report_id = $1` and then performs the band-shift reorder algorithm:
  //
  // - upward move (target > current): subtract 1 from `position` for every
  // row in `(current, target]` other than the moved photo,
  // - downward move (target < current): add 1 to `position` for every row
  // in `[target, current)` other than the moved photo,
  //
  // then sets the moved photo's `position` to `target`. The shift transiently
  // produces two rows with the same `(report_id, position)` value; the
  // `photos_report_position_unique` constraint is `DEFERRABLE INITIALLY
  // DEFERRED` (migration 0002) so PostgreSQL evaluates uniqueness once at
  // COMMIT. On any failure the entire `db.transaction` rolls back and the
  // pre-state is restored byte-for-byte.
  //
  // Returns the updated row as `{ id, caption, position, sequenceNumber }`;
  // the service layer is responsible for any snake_case conversion at the
  // wire boundary.
  async patchPhotoTransactional(
    reportId: string,
    photoId: string,
    patch: { caption?: string | null; position?: number },
  ): Promise<{
    id: string;
    caption: string | null;
    position: number;
    sequenceNumber: number;
  }> {
    return db.transaction(async (tx) => {
      // 1. Load + ownership check inside the transaction so reorder math runs
      // against a consistent snapshot. Both "row missing" and "row belongs to
      // a different report_id" surface as the same 404.
      const [photo] = await tx
        .select({
          id: photos.id,
          position: photos.position,
        })
        .from(photos)
        .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)))
        .limit(1);

      if (!photo) {
        throw notFound('Photo not found');
      }

      // 2. When a `position` update is requested, validate against the actual
      // photo count `k` for this report (the Zod schema only enforces the
      // hard upper bound of `PHOTO_MAX_PER_REPORT` (6); the runtime bound is
      // `[1, k]` where k is the count for this `report_id`).
      if (patch.position !== undefined) {
        const [counted] = await tx
          .select({ k: count() })
          .from(photos)
          .where(eq(photos.reportId, reportId));
        const k = counted?.k ?? 0;
        if (patch.position < 1 || patch.position > k) {
          throw badRequest('position_out_of_range', { min: 1, max: k });
        }
      }

      // 3. Apply caption patch.
      if (patch.caption !== undefined) {
        await tx
          .update(photos)
          .set({ caption: patch.caption })
          .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)));
      }

      // 4. Apply position patch with the band-shift reorder.
      if (patch.position !== undefined && patch.position !== photo.position) {
        const current = photo.position;
        const target = patch.position;

        if (target > current) {
          // Shift `(current, target]` down by 1 to free the target slot.
          await tx
            .update(photos)
            .set({ position: sql`${photos.position} - 1` })
            .where(
              and(
                eq(photos.reportId, reportId),
                ne(photos.id, photoId),
                gt(photos.position, current),
                lte(photos.position, target),
              ),
            );
        } else {
          // target < current — shift `[target, current)` up by 1.
          await tx
            .update(photos)
            .set({ position: sql`${photos.position} + 1` })
            .where(
              and(
                eq(photos.reportId, reportId),
                ne(photos.id, photoId),
                gte(photos.position, target),
                lt(photos.position, current),
              ),
            );
        }

        await tx
          .update(photos)
          .set({ position: target })
          .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)));
      }

      // 5. Read back the updated row so the response reflects post-commit
      // state (caption + position) along with the immutable sequence_number.
      const [updated] = await tx
        .select({
          id: photos.id,
          caption: photos.caption,
          position: photos.position,
          sequenceNumber: photos.sequenceNumber,
        })
        .from(photos)
        .where(and(eq(photos.id, photoId), eq(photos.reportId, reportId)))
        .limit(1);

      if (!updated) {
        throw notFound('Photo not found');
      }
      return updated;
    });
  },
};
