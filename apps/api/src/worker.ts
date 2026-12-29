import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { loadPlugins } from './modules/integrations/index.js';
import { Worker } from './modules/jobs/index.js';

/** The background worker: the same application without a web server. */
const config = loadConfig();
const app = await NestFactory.createApplicationContext(
  AppModule.register(config, await loadPlugins(config)),
  { bufferLogs: true },
);
app.useLogger(app.get(Logger));

const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort());

await app.get(Worker).run(stop.signal);
await app.close();
