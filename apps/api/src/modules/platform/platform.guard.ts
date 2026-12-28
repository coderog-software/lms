import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { ProblemException } from '../../http/problem.js';
import { ACCESS_RULE, type AccessRule } from '../access/index.js';
import { readSessionCookie } from '../identity/index.js';
import { PlatformAuthService } from './platform-auth.service.js';

/** Protects the platform's routes. The identity module's guard protects all others. */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PlatformAuthService) private readonly auth: PlatformAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (rule?.kind !== 'platform') return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = request.isPlatform ? readSessionCookie(request) : undefined;
    const auth = token ? await this.auth.authenticate(token) : null;
    if (!auth) throw new ProblemException(401, 'not_signed_in', 'Sign in first');
    if (!auth.twoFactorEnabled && !rule.duringSetup) {
      throw new ProblemException(
        403,
        'two_factor_setup_required',
        'Set up two-factor login before you continue',
      );
    }
    if (rule.superOnly && auth.role !== 'super_admin') {
      throw new ProblemException(403, 'forbidden', 'You do not have permission to do this');
    }
    request.platformAuth = auth;
    return true;
  }
}
