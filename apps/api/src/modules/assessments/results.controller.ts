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
  type StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  attemptSchema,
  courseListQuerySchema,
  type Exception,
  exceptionSchema,
  extensionSchema,
  gradebookSchema,
  gradesExportSchema,
  gradesQuerySchema,
  type GradesExport,
  marksSchema,
  type QuestionAnswers,
  type QuestionAnswersQuery,
  questionAnswersQuerySchema,
  questionAnswersSchema,
  type QuizStatistics,
  quizStatisticsSchema,
  resultListSchema,
  reviewSchema,
  type Attempt,
  type CourseListQuery,
  type Extension,
  type Gradebook,
  type GradesQuery,
  type Marks,
  type ResultList,
  type Review,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { csvFile } from '../../http/csv.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { ResultsService } from './results.service.js';
import { StatisticsService } from './statistics.service.js';

@ApiTags('Results')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1')
export class ResultsController {
  constructor(
    @Inject(ResultsService) private readonly results: ResultsService,
    @Inject(StatisticsService) private readonly statistics: StatisticsService,
  ) {}

  @Get('assessments/:id/results')
  @ApiOperation({ summary: 'Every student with their attempts' })
  @ApiInput(courseListQuerySchema, 'query')
  @ApiResult(resultListSchema)
  @ApiProblems(400, 401, 403, 404)
  list(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(courseListQuerySchema) query: CourseListQuery,
  ): Promise<ResultList> {
    return this.results.results(auth, id, query);
  }

  @Put('assessments/:id/exceptions/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Give one student other times or more attempts' })
  @ApiInput(exceptionSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  async setException(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @ValidBody(exceptionSchema) input: Exception,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.results.setException(auth, id, userId, input, client);
  }

  @Delete('assessments/:id/exceptions/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Let the same rules as for everyone apply to a student again' })
  @ApiProblems(401, 403, 404)
  async deleteException(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.results.setException(auth, id, userId, null, client);
  }

  @Get('assessments/:id/statistics')
  @ApiOperation({ summary: 'How a quiz went, and how good each of its questions is' })
  @ApiResult(quizStatisticsSchema)
  @ApiProblems(401, 403, 404, 409)
  quizStatistics(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<QuizStatistics> {
    return this.statistics.ofQuiz(auth, id);
  }

  @Get('assessments/:id/questions/:questionId/answers')
  @ApiOperation({ summary: 'All answers to one question, without names, to mark them in a row' })
  @ApiInput(questionAnswersQuerySchema, 'query')
  @ApiResult(questionAnswersSchema)
  @ApiProblems(400, 401, 403, 404)
  answersTo(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('questionId', ParseUUIDPipe) questionId: string,
    @ValidQuery(questionAnswersQuerySchema) query: QuestionAnswersQuery,
  ): Promise<QuestionAnswers> {
    return this.results.answersTo(auth, id, questionId, query);
  }

  @Get('submissions/:id')
  @ApiOperation({ summary: 'Work that a student handed in, with the right answers' })
  @ApiResult(reviewSchema)
  @ApiProblems(401, 403, 404, 409)
  review(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Review> {
    return this.results.review(auth, id);
  }

  @Put('submissions/:id/marks')
  @ApiOperation({ summary: 'Give points and feedback. Answers that are left out stay as they are' })
  @ApiInput(marksSchema)
  @ApiResult(reviewSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  mark(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(marksSchema) input: Marks,
    @Client() client: ClientInfo,
  ): Promise<Review> {
    return this.results.mark(auth, id, input, client);
  }

  @Post('submissions/:id/extension')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Give a student more time. Work that was handed in goes back to the student',
  })
  @ApiInput(extensionSchema)
  @ApiResult(attemptSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  extend(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(extensionSchema) input: Extension,
    @Client() client: ClientInfo,
  ): Promise<Attempt> {
    return this.results.extend(auth, id, input, client);
  }

  @Get('grades')
  @ApiOperation({ summary: 'The students of a course or a class with their best results' })
  @ApiInput(gradesQuerySchema, 'query')
  @ApiResult(gradebookSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  grades(
    @CurrentAuth() auth: Auth,
    @ValidQuery(gradesQuerySchema) query: GradesQuery,
  ): Promise<Gradebook> {
    return this.results.grades(auth, query);
  }

  @Get('exports/grades')
  @ApiOperation({ summary: 'The same as a file for spreadsheets' })
  @ApiInput(gradesExportSchema, 'query')
  @ApiProblems(400, 401, 403, 404, 422)
  async export(
    @CurrentAuth() auth: Auth,
    @ValidQuery(gradesExportSchema) query: GradesExport,
    @Client() client: ClientInfo,
  ): Promise<StreamableFile> {
    return csvFile('grades', await this.results.export(auth, query, client));
  }
}
