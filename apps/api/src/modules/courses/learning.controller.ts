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
  childListSchema,
  learnCourseSchema,
  learnLessonSchema,
  myCourseListSchema,
  type ChildList,
  type LearnCourse,
  type LearnLesson,
  type MyCourseList,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiProblems, ApiResult } from '../../http/openapi.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { LearningService } from './learning.service.js';

@ApiTags('Learning')
@SignedIn()
@Controller('api/v1/learning')
export class LearningController {
  constructor(@Inject(LearningService) private readonly learning: LearningService) {}

  @Get('courses')
  @ApiOperation({ summary: 'My courses and my progress' })
  @ApiResult(myCourseListSchema)
  @ApiProblems(401)
  courses(@CurrentAuth() auth: Auth): Promise<MyCourseList> {
    return this.learning.myCourses(auth);
  }

  @Get('children')
  @ApiOperation({ summary: 'The students whose guardian I am, and their progress' })
  @ApiResult(childListSchema)
  @ApiProblems(401)
  children(@CurrentAuth() auth: Auth): Promise<ChildList> {
    return this.learning.children(auth);
  }

  @Get('courses/:id')
  @ApiOperation({ summary: 'One of my courses with its lessons' })
  @ApiResult(learnCourseSchema)
  @ApiProblems(401, 404)
  course(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<LearnCourse> {
    return this.learning.course(auth, id);
  }

  @Post('courses/:id/enrollment')
  @HttpCode(204)
  @ApiOperation({ summary: 'Join a course that is open to all students' })
  @ApiProblems(401, 403, 404)
  async join(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.learning.join(auth, id, client);
  }

  @Get('lessons/:id')
  @ApiOperation({ summary: 'One lesson' })
  @ApiResult(learnLessonSchema)
  @ApiProblems(401, 403, 404)
  lesson(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<LearnLesson> {
    return this.learning.lesson(auth, id);
  }

  @Put('lessons/:id/completion')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark a lesson as complete' })
  @ApiProblems(401, 403, 404)
  async complete(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.learning.setCompleted(auth, id, true);
  }

  @Delete('lessons/:id/completion')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark a lesson as not complete' })
  @ApiProblems(401, 403, 404)
  async undo(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.learning.setCompleted(auth, id, false);
  }
}
