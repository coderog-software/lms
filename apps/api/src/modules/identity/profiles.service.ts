import { Inject, Injectable } from '@nestjs/common';
import type { GuardianList, Profile } from '@coderog/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import { guardianships, profiles, users } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { canManage, canSee, forbidden } from './delegation.js';
import { People, type PersonAccess, type UserRow } from './people.js';

const EMPTY: Profile = {
  phone: '',
  birthDate: null,
  school: '',
  grade: '',
  guardianName: '',
  guardianPhone: '',
  notes: '',
};

/** Personal details and guardians. Only for people who may change the account itself. */
@Injectable()
export class ProfilesService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(People) private readonly people: People,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async get(auth: Auth, userId: string): Promise<Profile> {
    return this.db.run(async (tx) => {
      await this.manageable(tx, auth, userId);
      const { phone, birthDate, school, grade, guardianName, guardianPhone, notes } = profiles;
      const [row] = await tx
        .select({ phone, birthDate, school, grade, guardianName, guardianPhone, notes })
        .from(profiles)
        .where(eq(profiles.userId, userId));
      return row ?? EMPTY;
    });
  }

  async update(auth: Auth, userId: string, input: Profile, client: ClientInfo): Promise<Profile> {
    await this.db.run(async (tx) => {
      const { row } = await this.manageable(tx, auth, userId);
      await tx
        .insert(profiles)
        .values({ ...input, tenantId: currentTenant().id, userId })
        .onConflictDoUpdate({
          target: [profiles.tenantId, profiles.userId],
          set: { ...input, updatedAt: new Date() },
        });
      // The log says that details changed, never what they are.
      await this.audit.record(tx, client, {
        action: 'user.profile_updated',
        actor: { id: auth.userId, name: auth.displayName },
        target: { id: userId, name: row.displayName },
      });
    });
    return input;
  }

  async guardians(auth: Auth, studentId: string): Promise<GuardianList> {
    return this.db.run(async (tx) => {
      await this.manageable(tx, auth, studentId);
      const items = await tx
        .select({
          id: users.id,
          displayName: users.displayName,
          contact: sql<string>`coalesce(${users.email}, ${users.username}, '')`,
        })
        .from(guardianships)
        .innerJoin(users, eq(users.id, guardianships.guardianId))
        .where(eq(guardianships.studentId, studentId))
        .orderBy(asc(users.displayName), asc(users.id));
      return { items };
    });
  }

  /** Lets a parent's account follow a student. */
  async addGuardian(
    auth: Auth,
    studentId: string,
    guardianId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const student = await this.manageable(tx, auth, studentId);
      const guardian = await this.find(tx, guardianId);
      if (!guardian || !canSee(auth, guardian.person)) throw notFound();
      const has = (person: PersonAccess, preset: string) =>
        person.assignments.some((assignment) => assignment.preset === preset);
      if (!has(student.person, 'student') || !has(guardian.person, 'parent')) {
        throw new ProblemException(
          422,
          'not_parent_and_student',
          'Choose a person with the Parent role, for a person with the Student role',
        );
      }
      const added = await tx
        .insert(guardianships)
        .values({ tenantId: currentTenant().id, studentId, guardianId })
        .onConflictDoNothing()
        .returning({ id: guardianships.guardianId });
      if (added.length > 0) {
        await this.record(tx, auth, client, 'guardian.added', student.row, guardian.row);
      }
    });
  }

  async removeGuardian(
    auth: Auth,
    studentId: string,
    guardianId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const student = await this.manageable(tx, auth, studentId);
      const removed = await tx
        .delete(guardianships)
        .where(
          and(eq(guardianships.studentId, studentId), eq(guardianships.guardianId, guardianId)),
        )
        .returning({ id: guardianships.guardianId });
      const guardian = await this.find(tx, guardianId);
      if (removed.length === 0 || !guardian) throw notFound();
      await this.record(tx, auth, client, 'guardian.removed', student.row, guardian.row);
    });
  }

  private async find(
    tx: TenantTransaction,
    id: string,
  ): Promise<{ row: UserRow; person: PersonAccess } | null> {
    const [row] = await tx.select().from(users).where(eq(users.id, id));
    return row ? { row, person: await this.people.access(tx, id) } : null;
  }

  /** Someone whose account I may change. For everyone else it answers that there is nobody. */
  async manageable(tx: TenantTransaction, auth: Auth, id: string) {
    const found = await this.find(tx, id);
    if (!found || !canSee(auth, found.person)) throw notFound();
    if (!canManage(auth, id, found.person)) throw forbidden();
    return found;
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'guardian.added' | 'guardian.removed',
    student: UserRow,
    guardian: UserRow,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: student.id, name: student.displayName },
      details: { guardian: guardian.displayName },
    });
  }
}

const notFound = () => new ProblemException(404, 'user_not_found', 'This person does not exist');
