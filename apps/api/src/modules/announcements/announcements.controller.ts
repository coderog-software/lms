import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  announcementListQuerySchema,
  announcementListSchema,
  announcementSchema,
  coursePlacesSchema,
  newAnnouncementSchema,
  type Announcement,
  type AnnouncementList,
  type AnnouncementListQuery,
  type CoursePlaces,
  type NewAnnouncement,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission, SignedIn } from '../access/index.js';
import { AnnouncementsService } from './announcements.service.js';

@ApiTags('Announcements')
@SignedIn({ apiKeys: 'announcements.publish' })
@Controller('api/v1/announcements')
export class AnnouncementsController {
  constructor(@Inject(AnnouncementsService) private readonly announcements: AnnouncementsService) {}

  @Get()
  @ApiOperation({ summary: 'What is new for me, newest first' })
  @ApiInput(announcementListQuerySchema, 'query')
  @ApiResult(announcementListSchema)
  @ApiProblems(401)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(announcementListQuerySchema) query: AnnouncementListQuery,
  ): Promise<AnnouncementList> {
    return this.announcements.list(auth, query);
  }

  @Get('places')
  @RequirePermission('announcements.publish')
  @ApiOperation({ summary: 'Where I may announce something' })
  @ApiResult(coursePlacesSchema)
  @ApiProblems(401, 403)
  places(@CurrentAuth() auth: Auth): Promise<CoursePlaces> {
    return this.announcements.places(auth);
  }

  @Post()
  @ApiOperation({ summary: 'Tell a class, a branch or everyone something' })
  @ApiInput(newAnnouncementSchema)
  @ApiResult(announcementSchema, 201)
  @ApiProblems(400, 401, 403, 404, 422)
  publish(
    @CurrentAuth() auth: Auth,
    @ValidBody(newAnnouncementSchema) input: NewAnnouncement,
    @Client() client: ClientInfo,
  ): Promise<Announcement> {
    return this.announcements.publish(auth, input, client);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Take an announcement back' })
  @ApiProblems(401, 403, 404)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.announcements.delete(auth, id, client);
  }
}
