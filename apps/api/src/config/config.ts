import { z } from 'zod';

const booleanFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  /** Connects as coderog_app, directly or through PgBouncer. */
  DATABASE_URL: z.url(),
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(10),
  /** `single` serves one organization on every address; `multi` serves many. */
  TENANCY_MODE: z.enum(['single', 'multi']).default('single'),
  /** multi: tenants live at <slug>.BASE_DOMAIN. single: the site's own address. */
  BASE_DOMAIN: z
    .string()
    .toLowerCase()
    .regex(/^[a-z0-9.-]+$/, 'Use a host name without a port or https://')
    .default('localhost'),
  /** single mode only: which organization to serve. */
  SINGLE_TENANT_SLUG: z.string().default('main'),
  /** This installation's cell. Requests for tenants placed elsewhere are refused. */
  CELL_ID: z.string().default('main'),
  /** Set to true only behind a proxy that overwrites X-Forwarded-* headers. */
  TRUST_PROXY: booleanFlag,
  /** Folder with the built web interface. Empty means API only. */
  WEB_ROOT: z.string().default(''),
});

export type AppConfig = z.infer<typeof configSchema>;
export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
