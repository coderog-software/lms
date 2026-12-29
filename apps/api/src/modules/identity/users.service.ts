import { Inject, Injectable } from '@nestjs/common';
import {
  PRESET_ROLE_KEYS,
  presetRole,
  type AccessLink,
  type Assignable,
  type NewAssignment,
  type NewUser,
  type Permission,
  type User,
  type UserList,
  type UserListQuery,
  type UserUpdate,
} from '@coderog/contracts';
import { and, asc, desc, eq, exists, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import {
  recoveryCodes,
  roleAssignments,
  roles,
  tenantSettings,
  users,
  userTokens,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import { type Auth, contains, presetPermissions } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { Events } from '../events/index.js';
import { Mailer } from '../mail/index.js';
import type { OrgUnitSummary } from '../organization/index.js';
import { PlanReader } from '../plans/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { AccessLinksService } from './access-links.service.js';
import { translateConflicts } from './database-errors.js';
import { canGive, canManage, canSee, checkScope, forbidden, isOwner } from './delegation.js';
import { People, type PersonAccess, toAssignment, type UserRow } from './people.js';
import { SessionsService } from './sessions.service.js';

const CONFLICTS = {
  users_tenant_id_email_key: ['email_taken', 'Another account uses this email address'],
  users_tenant_id_username_key: ['username_taken', 'Another account uses this username'],
  users_check: ['name_required', 'Give an email address or a username'],
  role_assignments_tenant_id_user_id_preset_role_id_org_unit__key: [
    'already_assigned',
    'This person already has this role',
  ],
} satisfies Record<string, [string, string]>;

@Injectable()
export class UsersService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(People) private readonly people: People,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(AccessLinksService) private readonly links: AccessLinksService,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(Events) private readonly events: Events,
  ) {}

  async list(auth: Auth, { search, cursor, limit }: UserListQuery): Promise<UserList> {
    const reach = auth.access.where('users.read');
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    return this.db.run(async (tx) => {
      const visible =
        reach === 'all'
          ? undefined
          : exists(
              tx
                .select({ one: sql`1` })
                .from(roleAssignments)
                .where(
                  and(
                    eq(roleAssignments.userId, users.id),
                    inArray(roleAssignments.orgUnitId, [...reach]),
                  ),
                ),
            );
      const rows = await tx
        .select()
        .from(users)
        .where(
          and(
            visible,
            cursor ? lt(users.id, cursor) : undefined,
            search
              ? or(
                  ilike(users.displayName, pattern),
                  ilike(users.email, pattern),
                  ilike(users.username, pattern),
                )
              : undefined,
          ),
        )
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const access = await this.people.accessOf(
        tx,
        page.map((row) => row.id),
      );
      return {
        items: page.map((row) => toUser(auth, row, access.get(row.id)!)),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  get(auth: Auth, id: string): Promise<User> {
    return this.db.run((tx) => this.read(tx, auth, id));
  }

  /** The roles and places this person may choose when adding or changing people. */
  async assignable(auth: Auth): Promise<Assignable> {
    return this.db.run(async (tx) => {
      const units = await this.people.units(tx);
      const reach = auth.access.where('roles.assign');
      const orgUnits = units.filter((unit) => reach === 'all' || reach.has(unit.id));
      const places = [...(reach === 'all' ? [null] : []), ...orgUnits.map((unit) => unit.id)];
      const possible = (permissions: readonly Permission[], onlyTenant = false) =>
        places.some(
          (place) => !(onlyTenant && place) && canGive(auth, { permissions }, place, units),
        );
      const custom = await tx.select().from(roles).orderBy(asc(roles.name));
      return {
        wholeOrganization: reach === 'all',
        orgUnits: orgUnits.map(({ id, name, kind }) => ({ id, name, kind })),
        presets: PRESET_ROLE_KEYS.filter((key) =>
          possible(presetPermissions(key), presetRole(key).scope === 'tenant'),
        ),
        custom: custom
          .filter((role) => possible(role.permissions as Permission[]))
          .map(({ id, name }) => ({ id, name })),
      };
    });
  }

  /** Creates an account and invites the person by email, or returns a link to hand over. */
  async create(
    auth: Auth,
    input: NewUser,
    client: ClientInfo,
  ): Promise<{ user: User; accessLink: AccessLink | null }> {
    return translateConflicts(
      this.db.run(async (tx) => {
        await this.plans.requireRoomForPerson(tx);
        const units = await this.people.units(tx);
        const [row] = await tx
          .insert(users)
          .values({
            tenantId: currentTenant().id,
            displayName: input.displayName,
            email: input.email,
            username: input.username,
            locale: input.locale,
          })
          .returning();
        const target = { id: row!.id, name: row!.displayName };
        for (const assignment of input.assignments) {
          await this.addAssignment(tx, auth, target.id, assignment, units);
        }
        const created = await this.people.access(tx, target.id);
        if (!contains(auth.access.where('users.manage'), created.access.presence))
          throw forbidden();
        await this.audit.record(tx, client, {
          action: 'user.created',
          actor: actor(auth),
          target,
          details: { roles: created.assignments.map(describe) },
        });
        await this.events.emit(tx, 'person.created', [{ personId: target.id }]);

        const host = this.address.trustedHost(client.host);
        let accessLink: AccessLink | null = null;
        if (input.email && this.mailer.enabled) {
          await this.links.send(tx, target.id, host, 'invitation');
        } else {
          accessLink = await this.links.create(tx, target.id, host, 'invitation');
        }
        return { user: toUser(auth, row!, created), accessLink };
      }),
      CONFLICTS,
    );
  }

  async update(auth: Auth, id: string, input: UserUpdate, client: ClientInfo): Promise<User> {
    return translateConflicts(
      this.db.run(async (tx) => {
        const { row, person } = await this.manageable(tx, auth, id);
        const { disabled, ...fields } = input;
        const changed = (['displayName', 'email', 'username'] as const).filter(
          (key) => fields[key] !== undefined && fields[key] !== row[key],
        );
        const target = { id, name: fields.displayName ?? row.displayName };

        if (changed.length > 0) {
          await tx
            .update(users)
            .set({ ...fields, updatedAt: new Date() })
            .where(eq(users.id, id));
          // A link sent to the old address must stop working.
          await tx.delete(userTokens).where(eq(userTokens.userId, id));
          await this.audit.record(tx, client, {
            action: 'user.updated',
            actor: actor(auth),
            target,
            details: { fields: changed },
          });
        }
        if (disabled !== undefined && disabled !== (row.status === 'disabled')) {
          const status = disabled ? 'disabled' : row.passwordHash ? 'active' : 'invited';
          if (!disabled) await this.plans.requireRoomForPerson(tx);
          await tx.update(users).set({ status, updatedAt: new Date() }).where(eq(users.id, id));
          if (disabled) {
            await tx.delete(userTokens).where(eq(userTokens.userId, id));
            await this.sessions.endAll(tx, id);
            if (isOwner(person.assignments)) await this.ensureOwnerRemains(tx);
          }
          await this.audit.record(tx, client, {
            action: disabled ? 'user.disabled' : 'user.enabled',
            actor: actor(auth),
            target,
          });
        }
        await this.events.emit(tx, 'person.updated', [{ personId: id }]);
        return this.read(tx, auth, id);
      }),
      CONFLICTS,
    );
  }

  async createAccessLink(auth: Auth, id: string, client: ClientInfo): Promise<AccessLink> {
    return this.db.run(async (tx) => {
      const { row } = await this.manageable(tx, auth, id);
      if (row.status === 'disabled') {
        throw new ProblemException(409, 'user_disabled', 'Turn this account on first');
      }
      await this.audit.record(tx, client, {
        action: 'user.access_link_created',
        actor: actor(auth),
        target: { id, name: row.displayName },
      });
      return this.links.create(tx, id, this.address.trustedHost(client.host), 'invitation');
    });
  }

  /** For a lost phone and lost recovery codes. */
  async resetTwoFactor(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { row } = await this.manageable(tx, auth, id);
      await tx.update(users).set({ totpSecret: null, totpEnabledAt: null }).where(eq(users.id, id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, id));
      await this.sessions.endAll(tx, id);
      await this.audit.record(tx, client, {
        action: 'user.two_factor_reset',
        actor: actor(auth),
        target: { id, name: row.displayName },
      });
    });
  }

  async assign(auth: Auth, id: string, input: NewAssignment, client: ClientInfo): Promise<User> {
    return translateConflicts(
      this.db.run(async (tx) => {
        await this.lock(tx, id);
        const { row, person } = await this.visible(tx, auth, id);
        if (!auth.access.covers(person.access)) throw forbidden();
        const units = await this.people.units(tx);
        const assignmentId = await this.addAssignment(tx, auth, id, input, units);
        const { assignments } = await this.people.access(tx, id);
        await this.audit.record(tx, client, {
          action: 'role.assigned',
          actor: actor(auth),
          target: { id, name: row.displayName },
          details: describe(assignments.find((item) => item.id === assignmentId)!),
        });
        return this.read(tx, auth, id);
      }),
      CONFLICTS,
    );
  }

  async unassign(auth: Auth, id: string, assignmentId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      await this.lock(tx, id);
      const { row, person } = await this.visible(tx, auth, id);
      const assignment = person.assignments.find((item) => item.id === assignmentId);
      if (!assignment) {
        throw new ProblemException(
          404,
          'assignment_not_found',
          'This person does not have this role',
        );
      }
      const units = await this.people.units(tx);
      if (!auth.access.covers(person.access)) throw forbidden();
      if (!canGive(auth, assignment, assignment.orgUnitId, units)) throw forbidden();
      await tx.delete(roleAssignments).where(eq(roleAssignments.id, assignmentId));
      if (assignment.preset === 'owner') await this.ensureOwnerRemains(tx);
      await this.audit.record(tx, client, {
        action: 'role.unassigned',
        actor: actor(auth),
        target: { id, name: row.displayName },
        details: describe(assignment),
      });
    });
  }

  private async addAssignment(
    tx: TenantTransaction,
    auth: Auth,
    userId: string,
    assignment: NewAssignment,
    units: OrgUnitSummary[],
  ): Promise<string> {
    checkScope(assignment, units);
    const { role, orgUnitId } = assignment;
    let permissions: readonly Permission[];
    if ('preset' in role) {
      permissions = presetPermissions(role.preset);
    } else {
      // Locked, so nobody can add permissions to the role while it is being given out.
      const [custom] = await tx.select().from(roles).where(eq(roles.id, role.roleId)).for('share');
      if (!custom) throw new ProblemException(422, 'role_not_found', 'This role does not exist');
      permissions = custom.permissions as Permission[];
    }
    if (!canGive(auth, { permissions }, orgUnitId, units)) throw forbidden();
    const [created] = await tx
      .insert(roleAssignments)
      .values({
        tenantId: currentTenant().id,
        userId,
        orgUnitId,
        ...('preset' in role ? { preset: role.preset } : { roleId: role.roleId }),
      })
      .returning({ id: roleAssignments.id });
    return created!.id;
  }

  /** Two owners could remove each other at the same moment, so these checks run one at a time. */
  private async ensureOwnerRemains(tx: TenantTransaction): Promise<void> {
    await tx.select({ id: tenantSettings.tenantId }).from(tenantSettings).for('update');
    const [owner] = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(roleAssignments, eq(roleAssignments.userId, users.id))
      .where(and(eq(roleAssignments.preset, 'owner'), eq(users.status, 'active')))
      .limit(1);
    if (!owner) {
      throw new ProblemException(
        409,
        'last_owner',
        'An organization needs at least one active owner',
      );
    }
  }

  private async read(tx: TenantTransaction, auth: Auth, id: string): Promise<User> {
    const { row, person } = await this.visible(tx, auth, id);
    return toUser(auth, row, person);
  }

  /** Makes changes to one person wait for each other, so checks stay true until the change. */
  private async lock(tx: TenantTransaction, id: string): Promise<void> {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, id)).for('update');
  }

  /** People out of reach look the same as people who do not exist. */
  private async visible(tx: TenantTransaction, auth: Auth, id: string) {
    const [row] = await tx.select().from(users).where(eq(users.id, id));
    const person = await this.people.access(tx, id);
    if (!row || !canSee(auth, person)) {
      throw new ProblemException(404, 'user_not_found', 'This person does not exist');
    }
    return { row, person };
  }

  private async manageable(tx: TenantTransaction, auth: Auth, id: string) {
    await this.lock(tx, id);
    const found = await this.visible(tx, auth, id);
    if (!canManage(auth, id, found.person)) throw forbidden();
    return found;
  }
}

const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });

const describe = (assignment: {
  preset: string | null;
  roleName: string | null;
  orgUnitName: string | null;
}) => ({
  role: assignment.preset ?? assignment.roleName,
  place: assignment.orgUnitName,
});

const toUser = (auth: Auth, row: UserRow, person: PersonAccess): User => ({
  id: row.id,
  displayName: row.displayName,
  email: row.email,
  username: row.username,
  status: row.status,
  twoFactorEnabled: row.totpEnabledAt !== null,
  lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  assignments: person.assignments.map(toAssignment),
  canManage: canManage(auth, row.id, person),
});
