import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { Worker } from './modules/jobs/index.js';

/** The background worker: the same application without a web server. */
const app = await NestFactory.createApplicationContext(AppModule.register(loadConfig()), {
  bufferLogs: true,
});
app.useLogger(app.get(Logger));

const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort());

await app.get(Worker).run(stop.signal);
await app.close();
