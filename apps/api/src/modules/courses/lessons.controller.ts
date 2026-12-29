import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  fileUploadSchema,
  lessonSchema,
  lessonUpdateSchema,
  newFileSchema,
  newLessonSchema,
  type FileUpload,
  type Lesson,
  type LessonUpdate,
  type NewFile,
  type NewLesson,
} from '@coderog/contracts';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { FileService } from '../files/index.js';
import { LessonsService } from './lessons.service.js';

@ApiTags('Lessons')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1')
export class LessonsController {
  constructor(
    @Inject(LessonsService) private readonly lessons: LessonsService,
    @Inject(FileService) private readonly files: FileService,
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
    return this.files.start(auth, 'lesson', lessonId, input);
  }
}
