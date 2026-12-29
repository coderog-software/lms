import { parseArgs } from 'node:util';
import { localeSchema, tenantTypeSchema, hexColorSchema } from '@coderog/contracts';
import pg from 'pg';
import { z } from 'zod';
import { migrate } from '../database/migrate.js';
import { checkPlugins } from './plugins.js';
import { newPassword, inviteOwner, invitePlatformAdmin, seedDemoPeople } from './people.js';
import { seedDemoAssessments } from './assessments.js';
import { seedDemoClasses } from './classes.js';
import { seedDemoCourses } from './courses.js';
import { seedDemoFinance } from './finance.js';
import { seedDemoReports } from './reports.js';
import { createTenant, seedDemo, type NewTenant } from './tenants.js';

const HELP = `CodeROG LMS commands (use DATABASE_OWNER_URL, a direct connection as coderog_owner)

  migrate          Apply pending database migrations
  tenant:create    --slug --name [--type] [--locale] [--locales a,b] [--time-zone] [--currency] [--color] [--domain]
                   --domain adds a custom domain and marks it as verified
  owner:invite     --name and --email or --username [--slug main]
                   Creates an owner and prints a one-time link for choosing a password.
                   For an existing owner, prints a new link.
  platform:invite  --name and --email
                   multi mode: creates a super admin for the platform and prints a one-time link.
                   For an existing super admin, prints a new link.
  plugins:check    <folder or package> ...   Checks plugins. Needs no database.
                   Without a name: the ones in PLUGINS.
  demo:seed        Add two demo organizations with people in every role, and print their password.
                   Running it again sets a new password. DEMO_PASSWORD chooses it.
`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    slug: { type: 'string' },
    name: { type: 'string' },
    email: { type: 'string' },
    username: { type: 'string' },
    type: { type: 'string', default: 'individual_tutor' },
    locale: { type: 'string', default: 'en' },
    locales: { type: 'string' },
    'time-zone': { type: 'string', default: 'UTC' },
    currency: { type: 'string', default: 'USD' },
    color: { type: 'string', default: '#1d4ed8' },
    domain: { type: 'string' },
    'if-missing': { type: 'boolean', default: false },
  },
});

function tenantFromFlags(): NewTenant {
  return z
    .object({
      slug: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/),
      name: z.string().min(1).max(200),
      type: tenantTypeSchema,
      defaultLocale: localeSchema,
      enabledLocales: z.array(localeSchema),
      timeZone: z.string().refine((zone) => {
        try {
          return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }));
        } catch {
          return false;
        }
      }, 'Use a time zone such as Asia/Colombo'),
      currency: z.string().regex(/^[A-Z]{3}$/),
      primaryColor: hexColorSchema,
      domain: z.string().toLowerCase().optional(),
    })
    .parse({
      slug: values.slug,
      name: values.name,
      type: values.type,
      defaultLocale: values.locale,
      enabledLocales: values.locales?.split(',') ?? [values.locale],
      timeZone: values['time-zone'],
      currency: values.currency,
      primaryColor: values.color,
      domain: values.domain,
    });
}

async function main(): Promise<void> {
  const [command] = positionals;
  if (command === 'plugins:check') {
    await checkPlugins(positionals.slice(1));
    return;
  }
  if (
    !command ||
    !['migrate', 'tenant:create', 'owner:invite', 'platform:invite', 'demo:seed'].includes(command)
  ) {
    process.stdout.write(HELP);
    process.exitCode = command === undefined ? 0 : 1;
    return;
  }
  const connectionString = process.env.DATABASE_OWNER_URL;
  if (!connectionString) throw new Error('Set DATABASE_OWNER_URL first.');

  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    if (command === 'migrate') {
      const applied = await migrate(client);
      console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date');
    } else if (command === 'tenant:create') {
      const created = await createTenant(client, tenantFromFlags(), values['if-missing']);
      console.log(created ? `Created ${values.slug}` : `${values.slug} already exists`);
    } else if (command === 'owner:invite') {
      const { url, expiresAt } = await inviteOwner(client, values);
      console.log(`Open this link before ${expiresAt} to choose a password:\n\n${url}\n`);
    } else if (command === 'platform:invite') {
      const { url, expiresAt } = await invitePlatformAdmin(client, values);
      console.log(`Open this link before ${expiresAt} to choose a password:\n\n${url}\n`);
    } else {
      const password = process.env.DEMO_PASSWORD || newPassword();
      await seedDemo(client);
      await seedDemoPeople(client, password);
      await seedDemoCourses(client);
      await seedDemoClasses(client);
      await seedDemoAssessments(client);
      await seedDemoFinance(client);
      await seedDemoReports(client);
      console.log(`Demo organizations are ready: nimali and brightpath
Sign in as owner, admin, teacher, student and so on (each role's name). Password: ${password}`);
    }
  } finally {
    await client.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof z.ZodError ? z.prettifyError(error) : error);
  process.exitCode = 1;
}
