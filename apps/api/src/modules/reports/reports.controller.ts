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
  analyticsQuerySchema,
  analyticsSchema,
  certificateListSchema,
  certificateQuerySchema,
  certificateSchema,
  coursePlacesSchema,
  courseReportQuerySchema,
  courseReportSchema,
  newCertificatesSchema,
  newTermSchema,
  publicCertificateSchema,
  reportCardListSchema,
  reportCardSchema,
  reportCommentSchema,
  reportSettingsSchema,
  revocationSchema,
  studentQuerySchema,
  termInputSchema,
  termListSchema,
  termSchema,
  termStudentListSchema,
  termStudentsQuerySchema,
  type Analytics,
  type AnalyticsQuery,
  type Certificate,
  type CertificateList,
  type CertificateQuery,
  type CoursePlaces,
  type CourseReport,
  type CourseReportQuery,
  type NewCertificates,
  type NewTerm,
  type PublicCertificate,
  type ReportCard,
  type ReportCardList,
  type ReportComment,
  type ReportSettings,
  type Revocation,
  type StudentQuery,
  type Term,
  type TermInput,
  type TermList,
  type TermStudentList,
  type TermStudentsQuery,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, Public, RequirePermission, SignedIn } from '../access/index.js';
import { AnalyticsService } from './analytics.service.js';
import { CertificatesService } from './certificates.service.js';
import { ReportSettingsService } from './settings.service.js';
import { TermsService } from './terms.service.js';

@ApiTags('Report cards')
@Controller('api/v1')
export class ReportsController {
  constructor(
    @Inject(TermsService) private readonly terms: TermsService,
    @Inject(ReportSettingsService) private readonly settings: ReportSettingsService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
  ) {}

  @Get('analytics')
  @RequirePermission('reports.read')
  @ApiOperation({ summary: 'How my places are doing in a period' })
  @ApiInput(analyticsQuerySchema, 'query')
  @ApiResult(analyticsSchema)
  @ApiProblems(400, 401, 403, 422)
  overview(
    @CurrentAuth() auth: Auth,
    @ValidQuery(analyticsQuerySchema) query: AnalyticsQuery,
  ): Promise<Analytics> {
    return this.analytics.read(auth, query);
  }

  @Get('report-places')
  @RequirePermission('reports.read')
  @ApiOperation({ summary: 'Places whose reports I may see' })
  @ApiResult(coursePlacesSchema)
  @ApiProblems(401, 403)
  places(@CurrentAuth() auth: Auth): Promise<CoursePlaces> {
    return this.analytics.places(auth);
  }

  @Get('report-settings')
  @RequirePermission('reports.manage')
  @ApiOperation({ summary: 'Grades, and the words on certificates' })
  @ApiResult(reportSettingsSchema)
  @ApiProblems(401, 403)
  getSettings(): Promise<ReportSettings> {
    return this.settings.get();
  }

  @Put('report-settings')
  @RequirePermission('reports.manage')
  @ApiOperation({ summary: 'Change them for the whole organization' })
  @ApiInput(reportSettingsSchema)
  @ApiResult(reportSettingsSchema)
  @ApiProblems(400, 401, 403)
  updateSettings(
    @CurrentAuth() auth: Auth,
    @ValidBody(reportSettingsSchema) input: ReportSettings,
    @Client() client: ClientInfo,
  ): Promise<ReportSettings> {
    return this.settings.update(auth, input, client);
  }

  @Get('terms')
  @SignedIn({ apiKeys: 'reports.manage' })
  @ApiOperation({ summary: 'Terms of my places, for staff' })
  @ApiResult(termListSchema)
  @ApiProblems(401, 403)
  list(@CurrentAuth() auth: Auth): Promise<TermList> {
    return this.terms.list(auth);
  }

  @Post('terms')
  @RequirePermission('reports.manage')
  @ApiOperation({ summary: 'Open a term' })
  @ApiInput(newTermSchema)
  @ApiResult(termSchema, 201)
  @ApiProblems(400, 401, 403, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newTermSchema) input: NewTerm,
    @Client() client: ClientInfo,
  ): Promise<Term> {
    return this.terms.create(auth, input, client);
  }

  @Put('terms/:id')
  @RequirePermission('reports.manage')
  @ApiOperation({ summary: 'Change an open term' })
  @ApiInput(termInputSchema)
  @ApiResult(termSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(termInputSchema) input: TermInput,
    @Client() client: ClientInfo,
  ): Promise<Term> {
    return this.terms.update(auth, id, input, client);
  }

  @Delete('terms/:id')
  @RequirePermission('reports.manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an open term with its comments' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.terms.delete(auth, id, client);
  }

  @Post('terms/:id/publish')
  @RequirePermission('reports.manage')
  @HttpCode(202)
  @ApiOperation({ summary: 'Make the report cards and show them to families' })
  @ApiResult(termSchema, 202)
  @ApiProblems(401, 403, 404, 409)
  publish(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<Term> {
    return this.terms.publish(auth, id, client);
  }

  @Post('terms/:id/withdraw')
  @RequirePermission('reports.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Hide the report cards again, to correct something' })
  @ApiResult(termSchema)
  @ApiProblems(401, 403, 404)
  withdraw(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<Term> {
    return this.terms.withdraw(auth, id, client);
  }

  @Get('terms/:id/students')
  @RequirePermission('reports.manage')
  @ApiOperation({ summary: 'Who gets a report card' })
  @ApiInput(termStudentsQuerySchema, 'query')
  @ApiResult(termStudentListSchema)
  @ApiProblems(400, 401, 403, 404)
  students(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(termStudentsQuerySchema) query: TermStudentsQuery,
  ): Promise<TermStudentList> {
    return this.terms.students(auth, id, query);
  }

  @Get('terms/:id/students/:studentId')
  @RequirePermission('reports.manage')
  @ApiOperation({ summary: 'One report card, as published or as it would be now' })
  @ApiResult(reportCardSchema)
  @ApiProblems(401, 403, 404)
  student(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ): Promise<ReportCard> {
    return this.terms.student(auth, id, studentId);
  }

  @Get('terms/:id/comments')
  @SignedIn()
  @ApiOperation({ summary: 'My students in a course or a class, with what I wrote about them' })
  @ApiInput(courseReportQuerySchema, 'query')
  @ApiResult(courseReportSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  courseReport(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(courseReportQuerySchema) query: CourseReportQuery,
  ): Promise<CourseReport> {
    return this.terms.courseReport(auth, id, query);
  }

  @Put('terms/:id/comments')
  @SignedIn()
  @HttpCode(204)
  @ApiOperation({ summary: 'Write about one student of mine' })
  @ApiInput(reportCommentSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  async comment(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(reportCommentSchema) input: ReportComment,
  ): Promise<void> {
    await this.terms.comment(auth, id, input);
  }
}

/** For students and guardians. Each call finds only what is theirs. */
@ApiTags('Learning')
@SignedIn()
@Controller('api/v1/learning')
export class LearningReportsController {
  constructor(
    @Inject(TermsService) private readonly terms: TermsService,
    @Inject(CertificatesService) private readonly certificates: CertificatesService,
  ) {}

  @Get('report-cards')
  @ApiOperation({ summary: 'My report cards, or those of a student whose guardian I am' })
  @ApiInput(studentQuerySchema, 'query')
  @ApiResult(reportCardListSchema)
  @ApiProblems(400, 401, 404)
  cards(
    @CurrentAuth() auth: Auth,
    @ValidQuery(studentQuerySchema) { studentId }: StudentQuery,
  ): Promise<ReportCardList> {
    return this.terms.mine(auth, studentId);
  }

  @Get('report-cards/:id')
  @ApiOperation({ summary: 'One of these report cards' })
  @ApiResult(reportCardSchema)
  @ApiProblems(401, 404)
  card(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<ReportCard> {
    return this.terms.myCard(auth, id);
  }

  @Get('certificates')
  @ApiOperation({ summary: 'My certificates, or those of a student whose guardian I am' })
  @ApiInput(studentQuerySchema, 'query')
  @ApiResult(certificateListSchema)
  @ApiProblems(400, 401, 404)
  mine(
    @CurrentAuth() auth: Auth,
    @ValidQuery(studentQuerySchema) { studentId }: StudentQuery,
  ): Promise<CertificateList> {
    return this.certificates.mine(auth, studentId);
  }
}

@ApiTags('Certificates')
@Controller('api/v1')
export class CertificatesController {
  constructor(@Inject(CertificatesService) private readonly certificates: CertificatesService) {}

  @Get('site/certificates/:code')
  @Public()
  @ApiOperation({ summary: 'Check a certificate with the code that is printed on it' })
  @ApiResult(publicCertificateSchema)
  @ApiProblems(404)
  check(@Param('code') code: string): Promise<PublicCertificate> {
    return this.certificates.check(code);
  }

  @Get('certificates')
  @SignedIn({ apiKeys: 'courses.manage' })
  @ApiOperation({ summary: 'Certificates of a course, for the people who edit it' })
  @ApiInput(certificateQuerySchema, 'query')
  @ApiResult(certificateListSchema)
  @ApiProblems(400, 401, 403, 404)
  ofCourse(
    @CurrentAuth() auth: Auth,
    @ValidQuery(certificateQuerySchema) { courseId }: CertificateQuery,
  ): Promise<CertificateList> {
    return this.certificates.ofCourse(auth, courseId);
  }

  @Post('certificates')
  @SignedIn({ apiKeys: 'courses.manage' })
  @ApiOperation({ summary: 'Give certificates to students of a course' })
  @ApiInput(newCertificatesSchema)
  @ApiResult(certificateListSchema, 201)
  @ApiProblems(400, 401, 403, 404, 422)
  issue(
    @CurrentAuth() auth: Auth,
    @ValidBody(newCertificatesSchema) input: NewCertificates,
    @Client() client: ClientInfo,
  ): Promise<CertificateList> {
    return this.certificates.issue(auth, input, client);
  }

  @Post('certificates/:id/revoke')
  @SignedIn({ apiKeys: 'courses.manage' })
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a certificate back' })
  @ApiInput(revocationSchema)
  @ApiResult(certificateSchema)
  @ApiProblems(400, 401, 403, 404)
  revoke(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(revocationSchema) { reason }: Revocation,
    @Client() client: ClientInfo,
  ): Promise<Certificate> {
    return this.certificates.revoke(auth, id, reason, client);
  }
}
