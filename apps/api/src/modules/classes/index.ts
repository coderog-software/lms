import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { CoursesModule } from '../courses/index.js';
import { MessagesModule } from '../messages/index.js';
import { OrganizationModule } from '../organization/index.js';
import { ClassAccess } from './class-access.js';
import { ClassPeople } from './class-people.service.js';
import { ClassesController } from './classes.controller.js';
import { ClassesService } from './classes.service.js';
import { MeetingRooms } from './meeting-rooms.service.js';
import { MeetingsService } from './meetings.service.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [AuditModule, CoursesModule, MessagesModule, OrganizationModule],
  controllers: [ClassesController, SessionsController],
  providers: [
    ClassAccess,
    ClassPeople,
    ClassesService,
    MeetingRooms,
    MeetingsService,
    SessionsService,
  ],
  exports: [ClassAccess],
})
export class ClassesModule {}

export { ClassAccess } from './class-access.js';
