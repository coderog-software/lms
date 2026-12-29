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
  classDetailSchema,
  classListQuerySchema,
  classListSchema,
  classStudentListSchema,
  classUpdateSchema,
  courseListQuerySchema,
  meetingProviderListSchema,
  newClassSchema,
  peopleIdsSchema,
  sessionDetailSchema,
  sessionTimeSchema,
  type CandidateList,
  type CandidateQuery,
  type ClassDetail,
  type ClassList,
  type ClassListQuery,
  type ClassStudent,
  type ClassUpdate,
  type CourseListQuery,
  type MeetingProviderList,
  type NewClass,
  type PeopleIds,
  type SessionDetail,
  type SessionTime,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { ClassPeople } from './class-people.service.js';
import { ClassesService } from './classes.service.js';
import { MeetingRooms } from './meeting-rooms.service.js';
import { SessionsService } from './sessions.service.js';

/** ClassAccess decides for each class. classes.test.ts lists who may do what. */
@ApiTags('Classes')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1/classes')
export class ClassesController {
  constructor(
    @Inject(ClassesService) private readonly classes: ClassesService,
    @Inject(ClassPeople) private readonly people: ClassPeople,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(MeetingRooms) private readonly rooms: MeetingRooms,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Classes that I run or teach, newest first' })
  @ApiInput(classListQuerySchema, 'query')
  @ApiResult(classListSchema)
  @ApiProblems(401)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(classListQuerySchema) query: ClassListQuery,
  ): Promise<ClassList> {
    return this.classes.list(auth, query);
  }

  @Post()
  @ApiOperation({ summary: 'Open a class of a course, with its weekly timetable' })
  @ApiInput(newClassSchema)
  @ApiResult(classDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newClassSchema) input: NewClass,
    @Client() client: ClientInfo,
  ): Promise<ClassDetail> {
    return this.classes.create(auth, input, client);
  }

  @Get('meeting-providers')
  @ApiOperation({ summary: 'Services that can make the online meeting of a class' })
  @ApiResult(meetingProviderListSchema)
  @ApiProblems(401)
  meetingProviders(): Promise<MeetingProviderList> {
    return this.rooms.providers();
  }

  @Get(':id')
  @ApiOperation({ summary: 'One class with its timetable and teachers' })
  @ApiResult(classDetailSchema)
  @ApiProblems(401, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<ClassDetail> {
    return this.classes.get(auth, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a class. A new timetable applies to lessons in the future' })
  @ApiInput(classUpdateSchema)
  @ApiResult(classDetailSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(classUpdateSchema) input: ClassUpdate,
    @Client() client: ClientInfo,
  ): Promise<ClassDetail> {
    return this.classes.update(auth, id, input, client);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a class without attendance' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.classes.delete(auth, id, client);
  }

  @Post(':id/meeting')
  @HttpCode(200)
  @ApiOperation({ summary: 'Try again to make the online meeting' })
  @ApiResult(classDetailSchema)
  @ApiProblems(401, 403, 404, 409, 502)
  makeMeeting(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClassDetail> {
    return this.classes.makeMeeting(auth, id);
  }

  @Get(':id/candidates')
  @ApiOperation({ summary: 'People who could be added to the class, at most 20' })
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
  @ApiOperation({ summary: 'Students and their attendance' })
  @ApiInput(courseListQuerySchema, 'query')
  @ApiResult(classStudentListSchema)
  @ApiProblems(401, 404)
  students(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(courseListQuerySchema) query: CourseListQuery,
  ): Promise<{ items: ClassStudent[]; nextCursor: string | null }> {
    return this.people.students(auth, id, query);
  }

  @Post(':id/students')
  @SignedIn({ apiKeys: 'enrollments.manage' })
  @HttpCode(204)
  @ApiOperation({
    summary: 'Add students. They are enrolled in the course too, if they are not yet',
  })
  @ApiInput(peopleIdsSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  async addStudents(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(peopleIdsSchema) input: PeopleIds,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.addStudents(auth, id, input.userIds, client);
  }

  @Delete(':id/students/:userId')
  @SignedIn({ apiKeys: 'enrollments.manage' })
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a student from the class, but not from the course' })
  @ApiProblems(401, 403, 404)
  async removeStudent(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.removeStudent(auth, id, userId, client);
  }

  @Put(':id/teachers/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Let someone hold the lessons of the class' })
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
  @ApiOperation({ summary: 'Remove a teacher from the class' })
  @ApiProblems(401, 403, 404)
  async removeTeacher(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.people.removeTeacher(auth, id, userId, client);
  }

  @Post(':id/sessions')
  @ApiOperation({ summary: 'Add a lesson outside the weekly timetable' })
  @ApiInput(sessionTimeSchema)
  @ApiResult(sessionDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409)
  addSession(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(sessionTimeSchema) input: SessionTime,
    @Client() client: ClientInfo,
  ): Promise<SessionDetail> {
    return this.sessions.add(auth, id, input, client);
  }
}
