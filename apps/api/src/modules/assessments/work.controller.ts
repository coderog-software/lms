import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CheckAnswer,
  checkAnswerSchema,
  fileUploadSchema,
  newFileSchema,
  type PaperQuestion,
  paperQuestionSchema,
  savedSchema,
  type Start,
  startSchema,
  submissionSchema,
  taskDetailSchema,
  taskListQuerySchema,
  taskListSchema,
  workSchema,
  type FileUpload,
  type NewFile,
  type Saved,
  type Submission,
  type TaskDetail,
  type TaskList,
  type TaskListQuery,
  type Work,
} from '@coderog/contracts';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { FileService } from '../files/index.js';
import { WorkService } from './work.service.js';

@ApiTags('Learning')
@SignedIn()
@Controller('api/v1/learning')
export class WorkController {
  constructor(
    @Inject(WorkService) private readonly work: WorkService,
    @Inject(FileService) private readonly files: FileService,
  ) {}

  @Get('assessments')
  @ApiOperation({ summary: 'My assignments and quizzes, the most urgent first' })
  @ApiInput(taskListQuerySchema, 'query')
  @ApiResult(taskListSchema)
  @ApiProblems(400, 401)
  mine(
    @CurrentAuth() auth: Auth,
    @ValidQuery(taskListQuerySchema) query: TaskListQuery,
  ): Promise<TaskList> {
    return this.work.tasks(auth, query);
  }

  @Get('children/:id/assessments')
  @ApiOperation({ summary: 'Those of a student whose guardian I am, with the results' })
  @ApiResult(taskListSchema)
  @ApiProblems(401, 404)
  ofChild(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<TaskList> {
    return this.work.tasks(auth, { studentId: id });
  }

  @Get('assessments/:id')
  @ApiOperation({ summary: 'One of my assignments or quizzes, with my attempts' })
  @ApiResult(taskDetailSchema)
  @ApiProblems(401, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<TaskDetail> {
    return this.work.task(auth, id);
  }

  @Post('assessments/:id/submissions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Begin, or go on with what I began on any device' })
  @ApiInput(startSchema)
  @ApiResult(submissionSchema)
  @ApiProblems(400, 401, 403, 404, 409, 429)
  start(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(startSchema) input: Start,
  ): Promise<Submission> {
    return this.work.start(auth, id, input);
  }

  @Get('submissions/:id')
  @ApiOperation({
    summary: 'My own work. The questions are in it while I work on it, and with the result',
  })
  @ApiResult(submissionSchema)
  @ApiProblems(401, 404)
  show(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Submission> {
    return this.work.get(auth, id);
  }

  @Put('submissions/:id')
  @ApiOperation({ summary: 'Save answers or text. An older answer never replaces a newer one' })
  @ApiInput(workSchema)
  @ApiResult(savedSchema)
  @ApiProblems(400, 401, 404, 409, 422)
  save(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(workSchema) input: Work,
  ): Promise<Saved> {
    return this.work.save(auth, id, input);
  }

  @Post('submissions/:id/questions/:questionId/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Practice: give an answer for good, and see whether it is right' })
  @ApiInput(checkAnswerSchema)
  @ApiResult(paperQuestionSchema)
  @ApiProblems(400, 401, 404, 409, 422)
  check(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @ValidBody(checkAnswerSchema) { value }: CheckAnswer,
  ): Promise<PaperQuestion> {
    return this.work.check(auth, id, questionId, value);
  }

  @Post('submissions/:id/files')
  @ApiOperation({ summary: 'Start an upload of a file for an assignment' })
  @ApiInput(newFileSchema)
  @ApiResult(fileUploadSchema, 201)
  @ApiProblems(400, 401, 404, 409, 413)
  addFile(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(newFileSchema) input: NewFile,
  ): Promise<FileUpload> {
    return this.files.start(auth, 'submission', id, input);
  }

  @Post('submissions/:id/hand-in')
  @HttpCode(200)
  @ApiOperation({ summary: 'Hand it in' })
  @ApiResult(submissionSchema)
  @ApiProblems(401, 404, 409, 422)
  handIn(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Submission> {
    return this.work.handIn(auth, id);
  }

  @Delete('submissions/:id/hand-in')
  @ApiOperation({ summary: 'Take an assignment back that nobody has marked yet' })
  @ApiResult(submissionSchema)
  @ApiProblems(401, 404, 409)
  takeBack(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Submission> {
    return this.work.takeBack(auth, id);
  }
}
