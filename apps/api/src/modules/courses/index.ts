import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { OrganizationModule } from '../organization/index.js';
import { CourseAccess } from './course-access.js';
import { CoursePeople } from './course-people.service.js';
import { CoursesController, PublicCoursesController } from './courses.controller.js';
import { CoursesService } from './courses.service.js';
import { LearningController } from './learning.controller.js';
import { LearningService } from './learning.service.js';
import { LessonFiles } from './lesson-files.js';
import { LessonsController } from './lessons.controller.js';
import { LessonsService } from './lessons.service.js';

@Module({
  imports: [AuditModule, OrganizationModule],
  controllers: [PublicCoursesController, CoursesController, LessonsController, LearningController],
  providers: [
    CourseAccess,
    CoursePeople,
    CoursesService,
    LearningService,
    LessonFiles,
    LessonsService,
  ],
  exports: [CourseAccess, CoursePeople],
})
export class CoursesModule {}

export { CourseAccess, type CourseRow, forbidden, reaches } from './course-access.js';
export { CoursePeople, matchesPerson } from './course-people.service.js';
