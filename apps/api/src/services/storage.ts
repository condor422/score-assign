import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Storage } from '@google-cloud/storage';
import { config } from '../config.js';

/** Where uploaded part PDFs are kept, addressed by object key. */
export interface ObjectStorage {
  readonly name: string;
  /** Streams `body` to `key` and resolves with the stored size in bytes. */
  put(key: string, body: Readable, contentType: string): Promise<number>;
  read(key: string): Promise<Buffer>;
  stream(key: string): Readable;
  remove(key: string): Promise<void>;
}

class GcsStorage implements ObjectStorage {
  readonly name = 'gcs';
  private readonly bucket;

  constructor(bucket: string, credentialsJson: string | undefined) {
    // Without inline credentials the client uses Application Default
    // Credentials: GOOGLE_APPLICATION_CREDENTIALS locally, the runtime
    // service account on Cloud Run.
    const storage = new Storage(
      credentialsJson ? { credentials: JSON.parse(credentialsJson) as Record<string, string> } : {},
    );
    this.bucket = storage.bucket(bucket);
  }

  async put(key: string, body: Readable, contentType: string): Promise<number> {
    const file = this.bucket.file(key);
    await pipeline(body, file.createWriteStream({ contentType, resumable: true }));
    const [metadata] = await file.getMetadata();
    return Number(metadata.size ?? 0);
  }

  async read(key: string): Promise<Buffer> {
    const [contents] = await this.bucket.file(key).download();
    return contents;
  }

  stream(key: string): Readable {
    return this.bucket.file(key).createReadStream();
  }

  async remove(key: string): Promise<void> {
    await this.bucket.file(key).delete({ ignoreNotFound: true });
  }
}

/** Files on local disk, for development and tests. */
class LocalStorage implements ObjectStorage {
  readonly name = 'local';

  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    const target = path.resolve(this.root, key);
    if (!target.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Invalid object key');
    return target;
  }

  async put(key: string, body: Readable): Promise<number> {
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    await pipeline(body, createWriteStream(target));
    return (await stat(target)).size;
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  stream(key: string): Readable {
    return createReadStream(this.resolve(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}

let instance: ObjectStorage | null = null;

export function objectStorage(): ObjectStorage {
  if (instance) return instance;
  if (config.STORAGE_PROVIDER === 'gcs') {
    if (!config.GCS_BUCKET) throw new Error('GCS_BUCKET must be set when STORAGE_PROVIDER=gcs');
    instance = new GcsStorage(config.GCS_BUCKET, config.GCS_CREDENTIALS_JSON || undefined);
  } else {
    instance = new LocalStorage(config.LOCAL_STORAGE_DIR);
  }
  return instance;
}
