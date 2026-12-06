import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../../config/env.js';
import { logger } from '../logger/logger.js';

/**
 * Where photos and the DOCX template live. The local driver keeps everything on
 * disk; the Supabase driver stores the originals in a private bucket and uses
 * the local directories as a cache, so the rest of the code can keep working
 * with file paths (sharp, docxtemplater image module, `res.sendFile`).
 */
export interface FileStore {
  /** Persists normalized photo bytes under `name` and returns its local path. */
  savePhoto(name: string, data: Buffer, mimeType: string): Promise<string>;
  /** Local path of a photo (fetched into the cache if needed), or `null` when missing. */
  resolvePhotoPath(name: string): Promise<string | null>;
  deletePhoto(name: string): Promise<void>;
  readTemplate(): Promise<Buffer>;
  saveTemplate(data: Buffer): Promise<void>;
  templateInfo(): Promise<{ size: number; lastModified: Date } | null>;
}

export const TEMPLATE_FILE_NAME = 'original_example.docx';
/**
 * Version of the template layout (its set of placeholders). The Supabase driver
 * stores the template under `templates/v<N>/`; bump this when the repo template
 * gets new placeholders, so production re-seeds the bucket from the repo instead
 * of rendering a stale copy. 2 — MBS-15 valuation (2025).
 */
export const TEMPLATE_VERSION = 7;
const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const photoPath = (name: string) =>
  path.join(env.PHOTOS_DIR, path.basename(name));
const templatePath = () => path.join(env.TEMPLATE_DIR, TEMPLATE_FILE_NAME);

async function unlinkQuietly(filePath: string) {
  try {
    await fsp.unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

async function readable(filePath: string) {
  try {
    await fsp.access(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

const localStore: FileStore = {
  async savePhoto(name, data) {
    await fsp.mkdir(env.PHOTOS_DIR, { recursive: true });
    const target = photoPath(name);
    await fsp.writeFile(target, data);
    return target;
  },
  async resolvePhotoPath(name) {
    const target = photoPath(name);
    return (await readable(target)) ? target : null;
  },
  async deletePhoto(name) {
    await unlinkQuietly(photoPath(name));
  },
  readTemplate: () => fsp.readFile(templatePath()),
  async saveTemplate(data) {
    await fsp.mkdir(env.TEMPLATE_DIR, { recursive: true });
    await fsp.writeFile(templatePath(), data);
  },
  async templateInfo() {
    try {
      const stats = await fsp.stat(templatePath());
      return { size: stats.size, lastModified: stats.mtime };
    } catch {
      return null;
    }
  },
};

function supabaseStore(client: SupabaseClient, bucket: string): FileStore {
  const objects = () => client.storage.from(bucket);
  const photoKey = (name: string) => `photos/${path.basename(name)}`;
  const templateDir = `templates/v${TEMPLATE_VERSION}`;
  const templateKey = `${templateDir}/${TEMPLATE_FILE_NAME}`;

  async function upload(key: string, data: Buffer, contentType: string) {
    const { error } = await objects().upload(key, data, {
      contentType,
      upsert: true,
    });
    if (error)
      throw new Error(`Supabase upload failed for ${key}: ${error.message}`);
  }

  async function download(key: string): Promise<Buffer | null> {
    const { data, error } = await objects().download(key);
    if (error || !data) {
      if (error && !/not found|400|404/i.test(error.message)) {
        logger.warn('supabase_download_failed', { key, reason: error.message });
      }
      return null;
    }
    return Buffer.from(await data.arrayBuffer());
  }

  return {
    async savePhoto(name, data, mimeType) {
      await upload(photoKey(name), data, mimeType);
      return localStore.savePhoto(name, data, mimeType);
    },
    async resolvePhotoPath(name) {
      const cached = await localStore.resolvePhotoPath(name);
      if (cached) return cached;
      const data = await download(photoKey(name));
      if (!data) return null;
      return localStore.savePhoto(name, data, '');
    },
    async deletePhoto(name) {
      const { error } = await objects().remove([photoKey(name)]);
      if (error)
        logger.warn('supabase_remove_failed', { name, reason: error.message });
      await localStore.deletePhoto(name);
    },
    async readTemplate() {
      const data = await download(templateKey);
      if (data) return data;
      // First run: seed the bucket from the template shipped with the repo.
      const local = await localStore.readTemplate();
      await upload(templateKey, local, DOCX_MIME);
      return local;
    },
    async saveTemplate(data) {
      await upload(templateKey, data, DOCX_MIME);
      await localStore.saveTemplate(data);
    },
    async templateInfo() {
      const { data, error } = await objects().list(templateDir, {
        search: TEMPLATE_FILE_NAME,
      });
      const entry = data?.find((o) => o.name === TEMPLATE_FILE_NAME);
      if (error || !entry) return localStore.templateInfo();
      const size = Number(
        (entry.metadata as { size?: number } | null)?.size ?? 0,
      );
      return { size, lastModified: new Date(entry.updated_at ?? Date.now()) };
    },
  };
}

function createFileStore(): FileStore {
  if (env.STORAGE_DRIVER === 'supabase') {
    const client = createClient(
      env.SUPABASE_URL as string,
      env.SUPABASE_SERVICE_ROLE_KEY as string,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    logger.info('File store: Supabase Storage', {
      bucket: env.SUPABASE_BUCKET,
    });
    return supabaseStore(client, env.SUPABASE_BUCKET);
  }
  return localStore;
}

export const fileStore: FileStore = createFileStore();
