import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, SessionInfo } from '@coderog/contracts';
import type { FastifyRequest } from 'fastify';
import type { Access } from './access.js';

/** The signed-in person, attached to the request by the guard in the identity module. */
export interface Auth {
  readonly userId: string;
  readonly displayName: string;
  readonly sessionId: string;
  readonly access: Access;
  readonly info: SessionInfo;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: Auth | null;
  }
}

export type AccessRule =
  | { kind: 'public' }
  /** `duringSetup`: also allowed while required two-factor login is not set up yet. */
  | { kind: 'signed-in'; duringSetup: boolean }
  | { kind: 'permission'; permission: Permission }
  /** Only on the platform's own address. The guard in the platform module checks it. */
  | { kind: 'platform'; superOnly: boolean; duringSetup: boolean };

export const ACCESS_RULE = 'coderog:access-rule';

/** Anyone can call this. */
export const Public = () => SetMetadata(ACCESS_RULE, { kind: 'public' } satisfies AccessRule);

/** Any signed-in person can call this, for their own account. */
export const SignedIn = (options: { duringSetup?: boolean } = {}) =>
  SetMetadata(ACCESS_RULE, {
    kind: 'signed-in',
    duringSetup: options.duringSetup ?? false,
  } satisfies AccessRule);

/** Needs this permission somewhere. The service then checks where. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS_RULE, { kind: 'permission', permission } satisfies AccessRule);

/** Any platform administrator, or only super admins. */
export const PlatformOnly = (options: { superOnly?: boolean; duringSetup?: boolean } = {}) =>
  SetMetadata(ACCESS_RULE, {
    kind: 'platform',
    superOnly: options.superOnly ?? false,
    duringSetup: options.duringSetup ?? false,
  } satisfies AccessRule);

export const CurrentAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Auth => {
    const { auth } = context.switchToHttp().getRequest<FastifyRequest>();
    if (!auth) throw new Error('This route has no signed-in person. Check its access decorator.');
    return auth;
  },
);
