import { z } from 'zod';

const booleanFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const addressSchema = z.object({
  /** `single` serves one organization on every address; `multi` serves many. */
  TENANCY_MODE: z.enum(['single', 'multi']).default('single'),
  /** multi: tenants live at <slug>.BASE_DOMAIN. single: the site's own address. */
  BASE_DOMAIN: z
    .string()
    .toLowerCase()
    .regex(/^[a-z0-9.-]+$/, 'Use a host name without a port or https://')
    .default('localhost'),
  /** The address people open, used in emails. multi: the tenant's own name replaces the host. */
  PUBLIC_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
});

const configSchema = addressSchema
  .extend({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
    /** Connects as coderog_app, directly or through PgBouncer. */
    DATABASE_URL: z.url(),
    /** multi only: connects as coderog_platform, straight to PostgreSQL. */
    DATABASE_PLATFORM_URL: z.union([z.literal(''), z.url()]).default(''),
    DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(10),
    /** How many jobs one worker does at the same time. Keep it below DATABASE_POOL_SIZE. */
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(4),
    /** single mode only: which organization to serve. */
    SINGLE_TENANT_SLUG: z.string().default('main'),
    /** This installation's cell. Requests for tenants placed elsewhere are refused. */
    CELL_ID: z.string().default('main'),
    /** Set to true only behind a proxy that overwrites X-Forwarded-* headers. */
    TRUST_PROXY: booleanFlag,
    /** 32 random bytes in hex. Encrypts two-factor secrets, so keep it with your backups. */
    APP_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'Use 64 hexadecimal characters'),
    /** Such as smtps://user:password@mail.example.com. Empty turns email off. */
    SMTP_URL: z.union([z.literal(''), z.url({ protocol: /^smtps?$/ })]).default(''),
    MAIL_FROM: z.union([z.literal(''), z.email()]).default(''),
    /** multi only: the name of the site where organizations sign up. */
    PLATFORM_NAME: z.string().min(1).max(80).default('CodeROG LMS'),
    /** Uploaded files go into this folder, unless S3_ENDPOINT is set. */
    STORAGE_PATH: z.string().min(1).default('storage'),
    /** S3 or anything compatible. Browsers must be able to reach this address too. */
    S3_ENDPOINT: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).default(''),
    S3_BUCKET: z.string().default(''),
    S3_REGION: z.string().default('auto'),
    S3_ACCESS_KEY_ID: z.string().default(''),
    S3_SECRET_ACCESS_KEY: z.string().default(''),
    /** The largest file someone can upload. */
    MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(5000).default(100),
    /** Space for the files of one organization. */
    TENANT_STORAGE_GB: z.coerce.number().min(0.001).max(1_000_000).default(5),
    /** A ClamAV server, such as antivirus:3310. It checks every upload. Empty means no checks. */
    CLAMAV_ADDRESS: z
      .union([
        z.literal(''),
        z.string().regex(/^([\w.-]+|\[[0-9a-f:]+\]):\d{1,5}$/i, 'Use host:port'),
      ])
      .default(''),
    /** Rooms for classes that meet online. meet.jit.si asks the teacher to sign in there. */
    JITSI_URL: z.url({ protocol: /^https?$/ }).default('https://meet.jit.si'),
    /** For your own Jitsi server that only lets people in with a signed token. */
    JITSI_APP_ID: z.string().default(''),
    JITSI_APP_SECRET: z.string().default(''),
    /**
     * Lets webhooks go to http:// and to addresses inside your own network. Only for a server whose
     * organizations you trust, because they could then reach whatever this server can reach.
     */
    PRIVATE_WEBHOOKS: booleanFlag,
    /** Plugins to load, separated by commas: names of packages, or paths. See docs/plugins.md. */
    PLUGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
      ),
    /** Where those packages are installed: the folder that contains node_modules. */
    PLUGINS_PATH: z.string().min(1).default('plugins'),
    /** Folder with the built web interface. Empty means API only. */
    WEB_ROOT: z.string().default(''),
  })
  .refine((config) => config.TENANCY_MODE === 'single' || config.DATABASE_PLATFORM_URL, {
    path: ['DATABASE_PLATFORM_URL'],
    message: 'Needed when TENANCY_MODE is multi',
  })
  .refine(
    (config) =>
      !config.S3_ENDPOINT ||
      (config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY),
    {
      path: ['S3_BUCKET'],
      message: 'Set S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY with S3_ENDPOINT',
    },
  )
  .refine((config) => !config.CLAMAV_ADDRESS || config.MAX_UPLOAD_MB <= 2000, {
    path: ['MAX_UPLOAD_MB'],
    message: 'ClamAV cannot check files above 2000 MB, so use a smaller limit with CLAMAV_ADDRESS',
  })
  .refine((config) => !config.SMTP_URL || config.MAIL_FROM, {
    path: ['MAIL_FROM'],
    message: 'Set the sender address when SMTP_URL is set',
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

/** Only what is needed to build links, for command-line tools. */
export const loadAddress = (env: NodeJS.ProcessEnv = process.env) => addressSchema.parse(env);
