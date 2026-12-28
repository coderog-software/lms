import { Global, Module } from '@nestjs/common';
import { JobQueue } from './job-queue.js';
import { Worker } from './worker.js';

@Global()
@Module({ providers: [JobQueue, Worker], exports: [JobQueue, Worker] })
export class JobsModule {}

export { JobQueue, Worker };
