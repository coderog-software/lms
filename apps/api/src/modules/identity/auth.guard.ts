import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { ProblemException } from '../../http/problem.js';
import { ACCESS_RULE, type AccessRule, type Auth } from '../access/index.js';
import { ApiKeysService } from './api-keys.service.js';
import { forbidden } from './delegation.js';
import { readSessionCookie } from './session-cookie.js';
import { SessionsService } from './sessions.service.js';

/** Protects every route. A route without an access decorator is refused, not open. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(ApiKeysService) private readonly keys: ApiKeysService,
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
    // Another system says who it is with a key. Then the cookie does not count.
    const key = /^Bearer +(.*)$/i.exec(request.headers.authorization ?? '')?.[1];
    const token = key === undefined ? readSessionCookie(request) : undefined;
    const auth =
      key !== undefined
        ? await this.byKey(request, rule, key.trim())
        : token
          ? await this.sessions.authenticate(token)
          : null;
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

  private async byKey(
    request: FastifyRequest,
    rule: Extract<AccessRule, { kind: 'signed-in' | 'permission' }>,
    key: string,
  ): Promise<Auth> {
    const found = await this.keys.authenticate(key);
    if (!found) {
      throw new ProblemException(401, 'invalid_api_key', 'This API key does not exist any more');
    }
    const { auth, readOnly } = found;
    if (!rule.apiKeys) {
      throw new ProblemException(403, 'not_for_api_keys', 'Only a person can do this');
    }
    if (readOnly && request.method !== 'GET' && request.method !== 'HEAD') {
      throw new ProblemException(403, 'api_key_read_only', 'This API key can only read');
    }
    const needed = rule.kind === 'permission' ? rule.permission : rule.apiKeys;
    if (!auth.access.hasAnywhere(needed)) {
      throw new ProblemException(403, 'forbidden', `This API key needs the permission ${needed}`);
    }
    return auth;
  }
}
