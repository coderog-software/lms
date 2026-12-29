import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExtension } from '@nestjs/swagger';
import type { Permission, SessionInfo } from '@coderog/contracts';
import type { FastifyRequest } from 'fastify';
import type { Access } from './access.js';

/** The signed-in person, attached to the request by the guard in the identity module. */
export interface Auth {
  readonly userId: string;
  readonly displayName: string;
  /** Empty when another system calls with an API key. */
  readonly sessionId: string;
  readonly apiKey: { id: string; name: string } | null;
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
  /** `apiKeys`: keys with this permission may call it too. Without it, no key may. */
  | { kind: 'signed-in'; duringSetup: boolean; apiKeys: Permission | null }
  | { kind: 'permission'; permission: Permission; apiKeys: boolean }
  /** Only on the platform's own address. The guard in the platform module checks it. */
  | { kind: 'platform'; superOnly: boolean; duringSetup: boolean };

export const ACCESS_RULE = 'coderog:access-rule';

/** Anyone can call this. */
export const Public = () => SetMetadata(ACCESS_RULE, { kind: 'public' } satisfies AccessRule);

/** Any signed-in person can call this, for their own account. */
export const SignedIn = ({
  duringSetup = false,
  apiKeys,
}: { duringSetup?: boolean; apiKeys?: Permission } = {}) =>
  applyDecorators(
    SetMetadata(ACCESS_RULE, {
      kind: 'signed-in',
      duringSetup,
      apiKeys: apiKeys ?? null,
    } satisfies AccessRule),
    ...(apiKeys ? forKeys(apiKeys) : []),
  );

/** Needs this permission somewhere. The service then checks where. API keys can have it too. */
export const RequirePermission = (
  permission: Permission,
  { apiKeys = true }: { apiKeys?: boolean } = {},
) =>
  applyDecorators(
    SetMetadata(ACCESS_RULE, { kind: 'permission', permission, apiKeys } satisfies AccessRule),
    ...(apiKeys ? forKeys(permission) : []),
  );

/** Shows in the API's description that a key can be used, and which permission it needs. */
const forKeys = (permission: Permission) => [
  ApiBearerAuth('apiKey'),
  ApiExtension('x-permission', permission),
];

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
