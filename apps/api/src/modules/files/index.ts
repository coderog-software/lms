import { Global, Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { Worker } from '../jobs/index.js';
import { FileService } from './file.service.js';
import { FilesController } from './files.controller.js';
import { LocalStorage } from './local-storage.js';
import { S3Storage } from './s3-storage.js';
import { FILE_STORAGE, type FileStorage, storageKey } from './storage.js';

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
    // The tenant itself is gone by now.
    this.worker.handle('organization.delete_files', async ({ tenantId, fileIds }) => {
      await this.storage.deleteTenant(tenantId, fileIds);
    });
  }
}

@Global()
@Module({
  controllers: [FilesController],
  providers: [
    FileService,
    {
      provide: FILE_STORAGE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): FileStorage =>
        config.S3_ENDPOINT ? new S3Storage(config) : new LocalStorage(config.STORAGE_PATH),
    },
    FileCleaner,
  ],
  exports: [FILE_STORAGE, FileService],
})
export class FilesModule {}

export { type FileOwner, type FileRules, FileService } from './file.service.js';
export { matchesType } from './file-type.js';
export { parseRange } from './range.js';
export { FILE_STORAGE, type FileStorage, storageKey } from './storage.js';
