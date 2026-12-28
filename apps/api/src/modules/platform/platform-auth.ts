import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PlatformRole } from '@coderog/contracts';
import type { FastifyRequest } from 'fastify';

/** The signed-in platform administrator. Never the same as a person in an organization. */
export interface PlatformAuth {
  readonly adminId: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: PlatformRole;
  readonly sessionId: string;
  readonly twoFactorEnabled: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    platformAuth?: PlatformAuth;
  }
}

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, context: ExecutionContext): PlatformAuth => {
    const { platformAuth } = context.switchToHttp().getRequest<FastifyRequest>();
    if (!platformAuth) throw new Error('This route has no administrator. Check its decorator.');
    return platformAuth;
  },
);
