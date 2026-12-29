import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  Res,
  type StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  attendanceHistoryQuerySchema,
  attendanceHistorySchema,
  attendanceInputSchema,
  classExportSchema,
  type AttendanceHistory,
  type AttendanceHistoryQuery,
  type ClassExport,
  cancellationSchema,
  myClassListSchema,
  sessionDetailSchema,
  sessionTimeSchema,
  timetableQuerySchema,
  timetableSchema,
  type AttendanceInput,
  type MyClassList,
  type SessionDetail,
  type SessionTime,
  type Timetable,
  type TimetableQuery,
} from '@coderog/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { csvFile } from '../../http/csv.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ProblemException } from '../../http/problem.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { MeetingsService } from './meetings.service.js';
import { SessionsService } from './sessions.service.js';

@ApiTags('Timetable')
@SignedIn({ apiKeys: 'courses.manage' })
@Controller('api/v1')
export class SessionsController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
  ) {}

  @Get('timetable')
  @ApiOperation({ summary: 'My lessons in a period, or those of a student whose guardian I am' })
  @ApiInput(timetableQuerySchema, 'query')
  @ApiResult(timetableSchema)
  @ApiProblems(400, 401, 404)
  timetable(
    @CurrentAuth() auth: Auth,
    @ValidQuery(timetableQuerySchema) query: TimetableQuery,
  ): Promise<Timetable> {
    return this.sessions.timetable(auth, query);
  }

  @Get('learning/classes')
  @SignedIn()
  @ApiOperation({ summary: 'The classes that I attend, with my attendance' })
  @ApiResult(myClassListSchema)
  @ApiProblems(401)
  myClasses(@CurrentAuth() auth: Auth): Promise<MyClassList> {
    return this.sessions.myClasses(auth);
  }

  @Get('learning/children/:id/classes')
  @SignedIn()
  @ApiOperation({ summary: 'The classes of a student whose guardian I am' })
  @ApiResult(myClassListSchema)
  @ApiProblems(401, 404)
  childClasses(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MyClassList> {
    return this.sessions.myClasses(auth, id);
  }

  @Get('learning/attendance')
  @SignedIn()
  @ApiOperation({ summary: 'My attendance, or that of a student whose guardian I am' })
  @ApiInput(attendanceHistoryQuerySchema, 'query')
  @ApiResult(attendanceHistorySchema)
  @ApiProblems(400, 401, 404)
  attendanceHistory(
    @CurrentAuth() auth: Auth,
    @ValidQuery(attendanceHistoryQuerySchema) query: AttendanceHistoryQuery,
  ): Promise<AttendanceHistory> {
    return this.sessions.attendance(auth, query);
  }

  @Get('exports/attendance')
  @ApiOperation({ summary: 'Attendance of a class as a file for spreadsheets' })
  @ApiInput(classExportSchema, 'query')
  @ApiProblems(400, 401, 403, 404, 422)
  async export(
    @CurrentAuth() auth: Auth,
    @ValidQuery(classExportSchema) query: ClassExport,
    @Client() client: ClientInfo,
  ): Promise<StreamableFile> {
    return csvFile('attendance', await this.sessions.export(auth, query, client));
  }

  @Get('sessions/:id')
  @ApiOperation({ summary: 'One lesson with its attendance, for the people who hold it' })
  @ApiResult(sessionDetailSchema)
  @ApiProblems(401, 403, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<SessionDetail> {
    return this.sessions.get(auth, id);
  }

  @Put('sessions/:id/time')
  @ApiOperation({ summary: 'Move one lesson to another time' })
  @ApiInput(sessionTimeSchema)
  @ApiResult(sessionDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  move(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(sessionTimeSchema) input: SessionTime,
    @Client() client: ClientInfo,
  ): Promise<SessionDetail> {
    return this.sessions.move(auth, id, input, client);
  }

  @Put('sessions/:id/cancellation')
  @ApiOperation({ summary: 'Cancel one lesson' })
  @ApiInput(cancellationSchema)
  @ApiResult(sessionDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  cancel(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(cancellationSchema) input: { note: string },
    @Client() client: ClientInfo,
  ): Promise<SessionDetail> {
    return this.sessions.cancel(auth, id, input.note, client);
  }

  @Delete('sessions/:id/cancellation')
  @ApiOperation({ summary: 'Hold a cancelled lesson after all' })
  @ApiResult(sessionDetailSchema)
  @ApiProblems(401, 403, 404, 409)
  restore(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<SessionDetail> {
    return this.sessions.restore(auth, id, client);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a lesson that was added by hand' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.sessions.delete(auth, id, client);
  }

  @Put('sessions/:id/attendance')
  @ApiOperation({ summary: 'Take attendance. People who are left out stay as they are' })
  @ApiInput(attendanceInputSchema)
  @ApiResult(sessionDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  attendance(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(attendanceInputSchema) input: AttendanceInput,
  ): Promise<SessionDetail> {
    return this.sessions.takeAttendance(auth, id, input);
  }

  @Get('sessions/:id/meeting')
  @SignedIn()
  @ApiOperation({ summary: 'Go to the online meeting of a lesson' })
  @ApiProblems(401, 404, 409)
  async join(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    let url: string;
    try {
      url = await this.meetings.join(auth, id);
    } catch (error) {
      // A browser opens this in a tab of its own, where nobody could read the answer.
      const page = request.headers['sec-fetch-dest'] === 'document';
      if (!(error instanceof ProblemException) || !page) throw error;
      url = `/meetings/${id}?problem=${error.code}`;
    }
    // The address can hold a personal token, so nothing may keep it.
    void reply.header('cache-control', 'no-store').redirect(url, 302);
  }
}
