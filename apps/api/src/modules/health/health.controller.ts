import { Controller, Get, Inject } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { DatabasePool } from '../../database/database.module.js';
import { ProblemException } from '../../http/problem.js';
import { Public } from '../access/index.js';

@ApiExcludeController()
@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(DatabasePool) private readonly database: DatabasePool) {}

  /** The process is running. Restart the server when this fails. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** The server can do work. Stop sending it traffic when this fails. */
  @Get('ready')
  async ready() {
    try {
      await this.database.pool.query('SELECT 1');
    } catch {
      throw new ProblemException(503, 'database_unavailable', 'The database is unavailable');
    }
    return { status: 'ok' };
  }
}
