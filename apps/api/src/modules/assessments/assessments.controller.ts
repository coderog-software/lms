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
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  assessmentDetailSchema,
  assessmentListQuerySchema,
  assessmentListSchema,
  assessmentUpdateSchema,
  fileUploadSchema,
  newAssessmentSchema,
  newFileSchema,
  newQuizQuestionSchema,
  questionIdsSchema,
  questionInputSchema,
  questionListQuerySchema,
  questionListSchema,
  questionSchema,
  type AssessmentDetail,
  type AssessmentList,
  type AssessmentListQuery,
  type AssessmentUpdate,
  type FileUpload,
  type NewAssessment,
  type NewFile,
  type NewQuizQuestion,
  type Question,
  type QuestionIds,
  type QuestionInput,
  type QuestionList,
  type QuestionListQuery,
  questionAssistantSchema,
  type QuestionAssistantInfo,
  suggestedQuestionsSchema,
  type SuggestedQuestions,
  suggestionInputSchema,
  type SuggestionInput,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { FileService } from '../files/index.js';
import { AssessmentsService } from './assessments.service.js';
import { QuestionsService } from './questions.service.js';
import { Suggestions } from './suggestions.service.js';

/** AssessmentAccess decides for each one. assessments.test.ts lists who may do what. */
@ApiTags('Assessments')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1')
export class AssessmentsController {
  constructor(
    @Inject(AssessmentsService) private readonly assessments: AssessmentsService,
    @Inject(QuestionsService) private readonly questions: QuestionsService,
    @Inject(FileService) private readonly files: FileService,
    @Inject(Suggestions) private readonly suggestions: Suggestions,
  ) {}

  @Get('assessments')
  @ApiOperation({ summary: 'Assignments and quizzes that I run, newest first' })
  @ApiInput(assessmentListQuerySchema, 'query')
  @ApiResult(assessmentListSchema)
  @ApiProblems(400, 401)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(assessmentListQuerySchema) query: AssessmentListQuery,
  ): Promise<AssessmentList> {
    return this.assessments.list(auth, query);
  }

  @Post('assessments')
  @ApiOperation({ summary: 'Add an assignment or a quiz to a course or one of its classes' })
  @ApiInput(newAssessmentSchema)
  @ApiResult(assessmentDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newAssessmentSchema) input: NewAssessment,
    @Client() client: ClientInfo,
  ): Promise<AssessmentDetail> {
    return this.assessments.create(auth, input, client);
  }

  @Get('assessments/:id')
  @ApiOperation({ summary: 'One assignment or quiz, with the right answers' })
  @ApiResult(assessmentDetailSchema)
  @ApiProblems(401, 403, 404)
  get(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AssessmentDetail> {
    return this.assessments.get(auth, id);
  }

  @Patch('assessments/:id')
  @ApiOperation({
    summary: 'Change the settings. More time also reaches students who have started',
  })
  @ApiInput(assessmentUpdateSchema)
  @ApiResult(assessmentDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(assessmentUpdateSchema) input: AssessmentUpdate,
    @Client() client: ClientInfo,
  ): Promise<AssessmentDetail> {
    return this.assessments.update(auth, id, input, client);
  }

  @Delete('assessments/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete it, when no student has started' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.assessments.delete(auth, id, client);
  }

  @Post('assessments/:id/files')
  @ApiOperation({ summary: 'Start an upload of a file for the students' })
  @ApiInput(newFileSchema)
  @ApiResult(fileUploadSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 413)
  addFile(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(newFileSchema) input: NewFile,
  ): Promise<FileUpload> {
    return this.files.start(auth, 'assessment', id, input);
  }

  @Post('assessments/:id/questions')
  @ApiOperation({ summary: 'Add a question to a quiz' })
  @ApiInput(newQuizQuestionSchema)
  @ApiResult(assessmentDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409)
  addQuestion(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(newQuizQuestionSchema) input: NewQuizQuestion,
  ): Promise<AssessmentDetail> {
    return this.questions.add(auth, id, input);
  }

  @Get('question-assistant')
  @ApiOperation({ summary: 'Whether an assistant can suggest questions here' })
  @ApiResult(questionAssistantSchema)
  @ApiProblems(401)
  assistant(): Promise<QuestionAssistantInfo> {
    return this.suggestions.assistant();
  }

  @Post('assessments/:id/question-suggestions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Let the assistant suggest questions. Nothing is saved' })
  @ApiInput(suggestionInputSchema)
  @ApiResult(suggestedQuestionsSchema)
  @ApiProblems(400, 401, 403, 404, 409, 429, 502)
  suggest(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(suggestionInputSchema) input: SuggestionInput,
  ): Promise<SuggestedQuestions> {
    return this.suggestions.suggest(auth, id, input);
  }

  @Post('assessments/:id/questions/from-bank')
  @ApiOperation({ summary: 'Copy questions from the bank of the course into a quiz' })
  @ApiInput(questionIdsSchema)
  @ApiResult(assessmentDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409)
  addFromBank(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(questionIdsSchema) input: QuestionIds,
  ): Promise<AssessmentDetail> {
    return this.questions.addFromBank(auth, id, input.questionIds);
  }

  @Put('assessments/:id/questions/order')
  @ApiOperation({ summary: 'Put the questions in another order' })
  @ApiInput(questionIdsSchema)
  @ApiResult(assessmentDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  reorder(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(questionIdsSchema) input: QuestionIds,
  ): Promise<AssessmentDetail> {
    return this.questions.reorder(auth, id, input.questionIds);
  }

  @Put('questions/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Change a question. In a quiz that has started, all answers are marked again',
  })
  @ApiInput(questionInputSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  async updateQuestion(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(questionInputSchema) input: QuestionInput,
  ): Promise<void> {
    await this.questions.update(auth, id, input);
  }

  @Delete('questions/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a question from a bank, or from a quiz that nobody has started',
  })
  @ApiProblems(401, 403, 404, 409)
  async deleteQuestion(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.questions.delete(auth, id);
  }

  @Get('courses/:id/questions')
  @ApiOperation({ summary: 'The question bank of a course, newest first' })
  @ApiInput(questionListQuerySchema, 'query')
  @ApiResult(questionListSchema)
  @ApiProblems(400, 401, 403, 404)
  bank(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(questionListQuerySchema) query: QuestionListQuery,
  ): Promise<QuestionList> {
    return this.questions.bank(auth, id, query);
  }

  @Post('courses/:id/questions')
  @ApiOperation({ summary: 'Add a question to the bank of a course' })
  @ApiInput(questionInputSchema)
  @ApiResult(questionSchema, 201)
  @ApiProblems(400, 401, 403, 404)
  addToBank(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(questionInputSchema) input: QuestionInput,
  ): Promise<Question> {
    return this.questions.addToBank(auth, id, input);
  }
}
