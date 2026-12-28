import { Global, Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { Worker } from '../jobs/index.js';
import { currentTenant } from '../tenancy/index.js';
import { LocalStorage } from './local-storage.js';
import { S3Storage } from './s3-storage.js';
import { FILE_STORAGE, type FileStorage } from './storage.js';

/** The tenant is part of every key, so one tenant's files are never found under another. */
export const storageKey = (fileId: string) => `${currentTenant().id}/${fileId}`;

@Injectable()
class FileCleaner implements OnModuleInit {
  constructor(
    @Inject(Worker) private readonly worker: Worker,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  onModuleInit(): void {
    this.worker.handle('files.delete', async ({ fileIds }) => {
      for (const id of fileIds) await this.storage.delete(storageKey(id));
    });
  }
}

@Global()
@Module({
  providers: [
    {
      provide: FILE_STORAGE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): FileStorage =>
        config.S3_ENDPOINT ? new S3Storage(config) : new LocalStorage(config.STORAGE_PATH),
    },
    FileCleaner,
  ],
  exports: [FILE_STORAGE],
})
export class FilesModule {}

export { matchesType, opensInline } from './file-type.js';
export { contentDisposition } from './s3-storage.js';
export { FILE_STORAGE, type FileStorage, WrongSizeError } from './storage.js';
