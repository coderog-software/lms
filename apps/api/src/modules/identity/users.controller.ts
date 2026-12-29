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
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  accessLinkSchema,
  assignableSchema,
  newAssignmentSchema,
  newUserResultSchema,
  newUserSchema,
  userListQuerySchema,
  userListSchema,
  userSchema,
  userUpdateSchema,
  type AccessLink,
  type Assignable,
  type NewAssignment,
  type NewUser,
  type NewUserResult,
  type User,
  type UserList,
  type UserListQuery,
  type UserUpdate,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { UsersService } from './users.service.js';

@ApiTags('People')
@Controller('api/v1/users')
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  @RequirePermission('users.read')
  @ApiOperation({ summary: 'People within reach of my roles, newest first' })
  @ApiInput(userListQuerySchema, 'query')
  @ApiResult(userListSchema)
  @ApiProblems(401, 403)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(userListQuerySchema) query: UserListQuery,
  ): Promise<UserList> {
    return this.users.list(auth, query);
  }

  @Get('assignable-roles')
  @RequirePermission('roles.assign')
  @ApiOperation({ summary: 'Roles and places that I may give to people' })
  @ApiResult(assignableSchema)
  @ApiProblems(401, 403)
  assignable(@CurrentAuth() auth: Auth): Promise<Assignable> {
    return this.users.assignable(auth);
  }

  @Post()
  @RequirePermission('users.manage')
  @ApiOperation({ summary: 'Add a person and invite them' })
  @ApiInput(newUserSchema)
  @ApiResult(newUserResultSchema, 201)
  @ApiProblems(400, 401, 403, 409, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newUserSchema) input: NewUser,
    @Client() client: ClientInfo,
  ): Promise<NewUserResult> {
    return this.users.create(auth, input, client);
  }

  @Get(':id')
  @RequirePermission('users.read')
  @ApiOperation({ summary: 'One person' })
  @ApiResult(userSchema)
  @ApiProblems(401, 403, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<User> {
    return this.users.get(auth, id);
  }

  @Patch(':id')
  @RequirePermission('users.manage')
  @ApiOperation({ summary: 'Change details, or turn an account off or on' })
  @ApiInput(userUpdateSchema)
  @ApiResult(userSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(userUpdateSchema) input: UserUpdate,
    @Client() client: ClientInfo,
  ): Promise<User> {
    return this.users.update(auth, id, input, client);
  }

  @Post(':id/access-link')
  @RequirePermission('users.manage', { apiKeys: false })
  @ApiOperation({ summary: 'Create a one-time link for choosing a password' })
  @ApiResult(accessLinkSchema, 201)
  @ApiProblems(401, 403, 404, 409)
  accessLink(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<AccessLink> {
    return this.users.createAccessLink(auth, id, client);
  }

  @Delete(':id/two-factor')
  @RequirePermission('users.manage', { apiKeys: false })
  @HttpCode(204)
  @ApiOperation({ summary: 'Turn two-factor login off for someone who lost their phone' })
  @ApiProblems(401, 403, 404)
  async resetTwoFactor(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.users.resetTwoFactor(auth, id, client);
  }

  @Post(':id/roles')
  @RequirePermission('roles.assign')
  @ApiOperation({ summary: 'Give a person a role' })
  @ApiInput(newAssignmentSchema)
  @ApiResult(userSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  assign(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(newAssignmentSchema) input: NewAssignment,
    @Client() client: ClientInfo,
  ): Promise<User> {
    return this.users.assign(auth, id, input, client);
  }

  @Delete(':id/roles/:assignmentId')
  @HttpCode(204)
  @RequirePermission('roles.assign')
  @ApiOperation({ summary: 'Take a role away' })
  @ApiProblems(401, 403, 404, 409)
  async unassign(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.users.unassign(auth, id, assignmentId, client);
  }
}
