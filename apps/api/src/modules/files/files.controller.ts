import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type FileInfo, fileInfoSchema } from '@coderog/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiProblems, ApiResult } from '../../http/openapi.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { FileService } from './file.service.js';
import { parseRange } from './range.js';
import { contentDisposition } from './s3-storage.js';
import { FILE_STORAGE, type FileStorage } from './storage.js';

/** An upload starts at the thing that the file belongs to, such as a lesson. */
@ApiTags('Files')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1/files')
export class FilesController {
  constructor(
    @Inject(FileService) private readonly files: FileService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  @Put(':id/content')
  @HttpCode(204)
  @ApiConsumes('application/octet-stream')
  @ApiOperation({ summary: 'Send the content of a new file' })
  @ApiProblems(401, 403, 404, 409, 422)
  async receive(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() content: unknown,
  ): Promise<void> {
    await this.files.receive(auth, id, content);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Finish an upload: checks the content and shows the file' })
  @ApiResult(fileInfoSchema)
  @ApiProblems(401, 403, 404, 409, 422, 503)
  complete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<FileInfo> {
    return this.files.complete(auth, id, client);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a file' })
  @ApiProblems(401, 403, 404)
  async deleteFile(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.files.delete(auth, id);
  }

  @Get(':id/content')
  @ApiOperation({ summary: 'Open or download a file that I may see' })
  @ApiProblems(401, 403, 404)
  async open(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { file, key, url } = await this.files.open(auth, id);
    if (url) {
      void reply.redirect(url, 302);
      return;
    }
    // The browser may keep a copy, but asks each time, so access can still be taken away.
    const etag = `"${id}"`;
    void reply.headers({ 'cache-control': 'private, no-cache', etag, 'accept-ranges': 'bytes' });
    if (request.headers['if-none-match'] === etag) {
      void reply.status(304).send();
      return;
    }
    const range = parseRange(request.headers.range, file.size);
    if (range === 'invalid') {
      void reply.status(416).header('content-range', `bytes */${file.size}`).send();
      return;
    }
    if (file.mimeType === 'application/pdf') {
      // The browser's own PDF viewer does not work under the site's content rules.
      void reply.removeHeader('content-security-policy');
    }
    if (range) {
      const { start, end } = range;
      void reply.status(206).header('content-range', `bytes ${start}-${end}/${file.size}`);
    }
    void reply
      .headers({
        'content-type': file.mimeType,
        'content-length': range ? range.end - range.start + 1 : file.size,
        'content-disposition': contentDisposition(file),
      })
      .send(this.storage.read(key, range ?? undefined));
  }
}
