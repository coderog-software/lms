import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { ClassesModule } from '../classes/index.js';
import { CoursesModule } from '../courses/index.js';
import { MessagesModule } from '../messages/index.js';
import { AssessmentAccess } from './assessment-access.js';
import { AssessmentsController } from './assessments.controller.js';
import { AssessmentsService } from './assessments.service.js';
import { Papers } from './papers.js';
import { QuestionsService } from './questions.service.js';
import { ResultsController } from './results.controller.js';
import { ResultsService } from './results.service.js';
import { Suggestions } from './suggestions.service.js';
import { WorkController } from './work.controller.js';
import { WorkService } from './work.service.js';

@Module({
  imports: [AuditModule, ClassesModule, CoursesModule, MessagesModule],
  controllers: [AssessmentsController, ResultsController, WorkController],
  providers: [
    AssessmentAccess,
    AssessmentsService,
    Papers,
    QuestionsService,
    ResultsService,
    Suggestions,
    WorkService,
  ],
  exports: [Papers],
})
export class AssessmentsModule {}

export { Papers };
