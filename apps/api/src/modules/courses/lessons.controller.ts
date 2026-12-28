import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  fileUploadSchema,
  lessonFileSchema,
  lessonSchema,
  lessonUpdateSchema,
  newFileSchema,
  newLessonSchema,
  type FileUpload,
  type Lesson,
  type LessonFile,
  type LessonUpdate,
  type NewFile,
  type NewLesson,
} from '@coderog/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { contentDisposition, FILE_STORAGE, type FileStorage } from '../files/index.js';
import { LessonFiles } from './lesson-files.js';
import { LessonsService } from './lessons.service.js';
import { parseRange } from './range.js';

@ApiTags('Lessons')
@SignedIn()
@Controller('api/v1')
export class LessonsController {
  constructor(
    @Inject(LessonsService) private readonly lessons: LessonsService,
    @Inject(LessonFiles) private readonly files: LessonFiles,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  @Post('courses/:id/lessons')
  @ApiOperation({ summary: 'Add a lesson, as a draft' })
  @ApiInput(newLessonSchema)
  @ApiResult(lessonSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409)
  create(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) courseId: string,
    @ValidBody(newLessonSchema) input: NewLesson,
  ): Promise<Lesson> {
    return this.lessons.create(auth, courseId, input);
  }

  @Get('lessons/:id')
  @ApiOperation({ summary: 'One lesson, for changing it' })
  @ApiResult(lessonSchema)
  @ApiProblems(401, 403, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Lesson> {
    return this.lessons.get(auth, id);
  }

  @Patch('lessons/:id')
  @ApiOperation({ summary: 'Change or publish a lesson' })
  @ApiInput(lessonUpdateSchema)
  @ApiResult(lessonSchema)
  @ApiProblems(400, 401, 403, 404)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(lessonUpdateSchema) input: LessonUpdate,
  ): Promise<Lesson> {
    return this.lessons.update(auth, id, input);
  }

  @Delete('lessons/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a lesson with its files' })
  @ApiProblems(401, 403, 404)
  async delete(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.lessons.delete(auth, id);
  }

  @Post('lessons/:id/files')
  @ApiOperation({ summary: 'Start an upload. Then send the content to the address in the answer' })
  @ApiInput(newFileSchema)
  @ApiResult(fileUploadSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 413)
  startUpload(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) lessonId: string,
    @ValidBody(newFileSchema) input: NewFile,
  ): Promise<FileUpload> {
    return this.files.start(auth, lessonId, input);
  }

  @Put('files/:id/content')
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

  @Post('files/:id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Finish an upload: checks the content and shows the file' })
  @ApiResult(lessonFileSchema)
  @ApiProblems(401, 403, 404, 409, 422)
  complete(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<LessonFile> {
    return this.files.complete(auth, id);
  }

  @Delete('files/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a file' })
  @ApiProblems(401, 403, 404)
  async deleteFile(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.files.delete(auth, id);
  }

  @Get('files/:id/content')
  @ApiOperation({ summary: 'Open or download a file of a lesson that I may see' })
  @ApiProblems(401, 404)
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
