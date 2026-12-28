/** Module boundaries. See docs/architecture.md. */
module.exports = {
  forbidden: [
    {
      name: 'module-public-api',
      comment: 'Use another module through its index.ts, never through its internal files.',
      severity: 'error',
      from: { path: '^apps/api/src/modules/([^/]+)/' },
      to: {
        path: '^apps/api/src/modules/([^/]+)/',
        pathNot: ['^apps/api/src/modules/$1/', '^apps/api/src/modules/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'outside-uses-module-public-api',
      severity: 'error',
      from: { path: '^apps/api/src/', pathNot: '^apps/api/src/modules/' },
      to: {
        path: '^apps/api/src/modules/[^/]+/',
        pathNot: '^apps/api/src/modules/[^/]+/index\\.ts$',
      },
    },
    {
      name: 'raw-database-pool',
      comment:
        'Reach tenant data through TenantDb. The raw pool does not set a tenant. The job worker needs it to find work for any tenant, and the platform module has a pool of its own.',
      severity: 'error',
      from: {
        path: '^apps/api/src/',
        pathNot: [
          '^apps/api/src/(modules/(tenancy|health|jobs|platform)|database|cli)/',
          '^apps/api/src/app\\.module\\.ts$',
        ],
      },
      to: {
        path: '(^apps/api/src/database/database\\.module\\.ts$|node_modules/(@types/)?pg/|^pg$)',
      },
    },
    { name: 'no-cycles', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)dist/' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'apps/api/tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'default', 'types'],
    },
  },
};
