import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { ProblemException } from '../../http/problem.js';
import { ACCESS_RULE, type AccessRule } from '../access/index.js';
import { forbidden } from './delegation.js';
import { readSessionCookie } from './session-cookie.js';
import { SessionsService } from './sessions.service.js';

/** Protects every route. A route without an access decorator is refused, not open. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (rule?.kind === 'public') return true;
    // The platform module's own guard checks these. They have no tenant and no tenant session.
    if (rule?.kind === 'platform') return true;
    if (!rule) throw forbidden();

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = readSessionCookie(request);
    const auth = token ? await this.sessions.authenticate(token) : null;
    if (!auth) throw new ProblemException(401, 'not_signed_in', 'Sign in first');

    if (auth.info.twoFactorSetupRequired && !(rule.kind === 'signed-in' && rule.duringSetup)) {
      throw new ProblemException(
        403,
        'two_factor_setup_required',
        'Set up two-factor login before you continue',
      );
    }
    if (rule.kind === 'permission' && !auth.access.hasAnywhere(rule.permission)) throw forbidden();
    request.auth = auth;
    return true;
  }
}
