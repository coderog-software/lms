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
  candidateListSchema,
  candidateQuerySchema,
  courseDetailSchema,
  courseListQuerySchema,
  courseListSchema,
  coursePlacesSchema,
  courseStudentListQuerySchema,
  courseStudentListSchema,
  courseUpdateSchema,
  moduleInputSchema,
  newCourseSchema,
  outlineSchema,
  peopleIdsSchema,
  publicCourseListSchema,
  type CandidateList,
  type CandidateQuery,
  type CourseDetail,
  type CourseList,
  type CourseListQuery,
  type CoursePlaces,
  type CourseStudentList,
  type CourseUpdate,
  type ModuleInput,
  type NewCourse,
  type Outline,
  type PeopleIds,
  type PublicCourseList,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, Public, RequirePermission, SignedIn } from '../access/index.js';
import { CoursePeople } from './course-people.service.js';
import { CoursesService } from './courses.service.js';

@ApiTags('Site')
@Public()
@Controller('api/v1/site/courses')
export class PublicCoursesController {
  constructor(@Inject(CoursesService) private readonly courses: CoursesService) {}

  @Get()
  @ApiOperation({ summary: 'Courses that visitors may see' })
  @ApiResult(publicCourseListSchema)
  list(): Promise<PublicCourseList> {
    return this.courses.listPublic();
  }
}

/**
 * Teachers may run their own courses without any permission, so most of these routes only ask for
 * a signed-in person. CourseAccess then decides for each course; courses.test.ts lists who may do what.
 */
@ApiTags('Courses')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1/courses')
export class CoursesController {
  constructor(
    @Inject(CoursesService) private readonly courses: CoursesService,
    @Inject(CoursePeople) private readonly people: CoursePeople,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Courses that I run or teach, newest first' })
  @ApiInput(courseListQuerySchema, 'query')
  @ApiResult(courseListSchema)
  @ApiProblems(401)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(courseListQuerySchema) query: CourseListQuery,
  ): Promise<CourseList> {
    return this.courses.list(auth, query);
  }

  @Post()
  @RequirePermission('courses.create')
  @ApiOperation({ summary: 'Open a new course, as a draft' })
  @ApiInput(newCourseSchema)
  @ApiResult(courseDetailSchema, 201)
  @ApiProblems(400, 401, 403, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newCourseSchema) input: NewCourse,
    @Client() client: ClientInfo,
  ): Promise<CourseDetail> {
    return this.courses.create(auth, input, client);
  }

  @Get('places')
  @RequirePermission('courses.create')
  @ApiOperation({ summary: 'Where I may open a course' })
  @ApiResult(coursePlacesSchema)
  @ApiProblems(401, 403)
  places(@CurrentAuth() auth: Auth): Promise<CoursePlaces> {
    return this.courses.places(auth);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One course with its sections, lessons and teachers' })
  @ApiResult(courseDetailSchema)
  @ApiProblems(401, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<CourseDetail> {
    return this.courses.get(auth, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a course, or publish or archive it' })
  @ApiInput(courseUpdateSchema)
  @ApiResult(courseDetailSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(courseUpdateSchema) input: CourseUpdate,
    @Client() client: ClientInfo,
  ): Promise<CourseDetail> {
    return this.courses.update(auth, id, input, client);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a course that nobody ever joined' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.courses.delete(auth, id, client);
  }

  @Post(':id/modules')
  @ApiOperation({ summary: 'Add a section' })
  @ApiInput(moduleInputSchema)
  @ApiResult(courseDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409)
  createModule(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(moduleInputSchema) input: ModuleInput,
  ): Promise<CourseDetail> {
    return this.courses.createModule(auth, id, input);
  }

  @Patch(':id/modules/:moduleId')
  @ApiOperation({ summary: 'Rename a section' })
  @ApiInput(moduleInputSchema)
  @ApiResult(courseDetailSchema)
  @ApiProblems(400, 401, 403, 404)
  updateModule(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('moduleId', ParseUUIDPipe) moduleId: string,
    @ValidBody(moduleInputSchema) input: ModuleInput,
  ): Promise<CourseDetail> {
    return this.courses.updateModule(auth, id, moduleId, input);
  }

  @Delete(':id/modules/:moduleId')
  @ApiOperation({ summary: 'Delete an empty section' })
  @ApiResult(courseDetailSchema)
  @ApiProblems(401, 403, 404, 409)
  deleteModule(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('moduleId', ParseUUIDPipe) moduleId: string,
  ): Promise<CourseDetail> {
    return this.courses.deleteModule(auth, id, moduleId);
  }

  @Put(':id/outline')
  @ApiOperation({ summary: 'Put sections and lessons in a new order' })
  @ApiInput(outlineSchema)
  @ApiResult(courseDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  reorder(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(outlineSchema) input: Outline,
  ): Promise<CourseDetail> {
    return this.courses.reorder(auth, id, input);
  }

  @Get(':id/candidates')
  @ApiOperation({ summary: 'People who could be added to the course, at most 20' })
  @ApiInput(candidateQuerySchema, 'query')
  @ApiResult(candidateListSchema)
  @ApiProblems(400, 401, 403, 404)
  candidates(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(candidateQuerySchema) query: CandidateQuery,
  ): Promise<CandidateList> {
    return this.people.candidates(auth, id, query);
  }

  @Get(':id/students')
  @SignedIn({ apiKeys: 'enrollments.manage' })
  @ApiOperation({ summary: 'Students and their progress' })
  @ApiInput(courseStudentListQuerySchema, 'query')
  @ApiResult(courseStudentListSchema)
  @ApiProblems(401, 404)
  students(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(courseStudentListQuerySchema) query: CourseListQuery,
  ): Promise<CourseStudentList> {
    return this.people.students(auth, id, query);
  }

  @Post(':id/students')
  @SignedIn({ apiKeys: 'enrollments.manage' })
  @HttpCode(204)
  @ApiOperation({ summary: 'Enroll students' })
  @ApiInput(peopleIdsSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  async enroll(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(peopleIdsSchema) { userIds }: PeopleIds,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.enroll(auth, id, userIds, client);
  }

  @Delete(':id/students/:userId')
  @SignedIn({ apiKeys: 'enrollments.manage' })
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a student. Their progress is kept' })
  @ApiProblems(401, 403, 404)
  async unenroll(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.unenroll(auth, id, userId, client);
  }

  @Put(':id/teachers/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Let someone run the course' })
  @ApiProblems(401, 403, 404, 422)
  async addTeacher(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.addTeacher(auth, id, userId, client);
  }

  @Delete(':id/teachers/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a teacher from the course' })
  @ApiProblems(401, 403, 404)
  async removeTeacher(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.removeTeacher(auth, id, userId, client);
  }
}
