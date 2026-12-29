import { randomInt } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type {
  Certificate,
  CertificateList,
  NewCertificates,
  PublicCertificate,
} from '@coderog/contracts';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { certificates, enrollments, users } from '../../database/schema.js';
import { dayIn } from '../../dates.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { ClassAccess } from '../classes/index.js';
import { CourseAccess } from '../courses/index.js';
import { Events } from '../events/index.js';
import { type Composer, Messages } from '../messages/index.js';
import { OrganizationReader } from '../organization/index.js';
import { currentTenant, TenantDb } from '../tenancy/index.js';
import { ReportSettingsService } from './settings.service.js';

/** Without letters and digits that look alike, because people type it from paper. */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () =>
  Array.from({ length: 3 }, () =>
    Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''),
  ).join('-');

/** Certificates for finished courses. Anyone who has the code can check one. */
@Injectable()
export class CertificatesService implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(CourseAccess) private readonly courses: CourseAccess,
    @Inject(ClassAccess) private readonly classAccess: ClassAccess,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(ReportSettingsService) private readonly settings: ReportSettingsService,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.messages.register('certificate', this.compose);
  }

  async ofCourse(auth: Auth, courseId: string): Promise<CertificateList> {
    return this.db.run(async (tx) => {
      await this.courses.forStaff(tx, auth, courseId, 'edit');
      const rows = await tx
        .select()
        .from(certificates)
        .where(eq(certificates.courseId, courseId))
        .orderBy(desc(certificates.id))
        .limit(1000);
      return { items: rows.map(toCertificate) };
    });
  }

  /** My own, or those of a student whose guardian I am. */
  async mine(auth: Auth, studentId?: string): Promise<CertificateList> {
    return this.db.run(async (tx) => {
      const student = await this.classAccess.student(tx, auth, studentId);
      const rows = await tx
        .select()
        .from(certificates)
        .where(and(eq(certificates.studentId, student), isNull(certificates.revokedAt)))
        .orderBy(desc(certificates.id))
        .limit(200);
      return { items: rows.map(toCertificate) };
    });
  }

  /** Students who already have one for this course keep the one they have. */
  async issue(
    auth: Auth,
    { courseId, studentIds }: NewCertificates,
    client: ClientInfo,
  ): Promise<CertificateList> {
    return this.db.run(async (tx) => {
      const { course } = await this.courses.forStaff(tx, auth, courseId, 'edit');
      const wanted = [...new Set(studentIds)];
      const students = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(enrollments)
        .innerJoin(users, eq(users.id, enrollments.userId))
        .where(
          and(
            eq(enrollments.courseId, courseId),
            eq(enrollments.status, 'active'),
            inArray(enrollments.userId, wanted),
          ),
        );
      if (students.length !== wanted.length) {
        throw new ProblemException(422, 'person_not_in_course', 'Someone is not in this course');
      }
      const settings = await this.settings.read(tx);
      const issuedOn = dayIn(await this.organization.timeZone(tx, course.orgUnitId));
      const created = await tx
        .insert(certificates)
        .values(
          students.map((student) => ({
            tenantId: currentTenant().id,
            code: newCode(),
            studentId: student.id,
            courseId,
            studentName: student.displayName,
            courseTitle: course.title,
            title: settings.certificateTitle,
            text: settings.certificateText,
            signerName: settings.signerName,
            signerRole: settings.signerRole,
            issuedOn,
          })),
        )
        .onConflictDoNothing()
        .returning();
      if (created.length > 0) {
        await this.audit.record(tx, client, {
          action: 'certificate.issued',
          actor: { id: auth.userId, name: auth.displayName },
          target: { id: courseId, name: course.title },
          details: { students: created.map(({ studentName }) => studentName) },
        });
        await this.messages.notify(
          tx,
          'certificate',
          created.map(({ id }) => id),
        );
        await this.events.emit(
          tx,
          'certificate.issued',
          created.map(({ id, studentId }) => ({ certificateId: id, courseId, studentId })),
        );
      }
      return this.ofCourse(auth, courseId);
    });
  }

  /** The page of a revoked certificate stays, and says that it does not count. */
  async revoke(
    auth: Auth,
    id: string,
    revokeReason: string,
    client: ClientInfo,
  ): Promise<Certificate> {
    return this.db.run(async (tx) => {
      const [row] = await tx
        .select()
        .from(certificates)
        .where(eq(certificates.id, id))
        .for('update');
      if (!row?.courseId) throw certificateNotFound();
      try {
        await this.courses.forStaff(tx, auth, row.courseId, 'edit');
      } catch (error) {
        if (error instanceof ProblemException && error.getStatus() === 404) {
          throw certificateNotFound();
        }
        throw error;
      }
      if (row.revokedAt) return toCertificate(row);
      const [revoked] = await tx
        .update(certificates)
        .set({ revokedAt: new Date(), revokeReason })
        .where(eq(certificates.id, id))
        .returning();
      await this.audit.record(tx, client, {
        action: 'certificate.revoked',
        actor: { id: auth.userId, name: auth.displayName },
        target: { id, name: row.studentName },
        details: { course: row.courseTitle, reason: revokeReason },
      });
      return toCertificate(revoked!);
    });
  }

  async check(typed: string): Promise<PublicCertificate> {
    const letters = typed.toUpperCase().replace(/[^0-9A-Z]/g, '');
    const code = letters.match(/.{1,4}/g)?.join('-') ?? '';
    return this.db.run(async (tx) => {
      const [row] = await tx.select().from(certificates).where(eq(certificates.code, code));
      if (!row) throw certificateNotFound();
      const { studentName, courseTitle, title, text, signerName, signerRole, issuedOn } = row;
      return {
        code,
        studentName,
        courseTitle,
        title,
        text,
        signerName,
        signerRole,
        issuedOn,
        revoked: row.revokedAt !== null,
      };
    });
  }

  private readonly compose: Composer = async (tx, ids) => {
    const rows = await tx
      .select()
      .from(certificates)
      .where(and(inArray(certificates.id, ids), isNull(certificates.revokedAt)));
    const studentIds = rows.flatMap(({ studentId }) => studentId ?? []);
    const family = await this.messages.families(tx, studentIds);
    return {
      notes: rows.flatMap((row) =>
        (row.studentId ? family(row.studentId) : []).map((userId) => ({
          about: row.id,
          userId,
          path: `/certificates/${row.code}`,
          values: () => ({ student: row.studentName, course: row.courseTitle }),
        })),
      ),
    };
  };
}

const toCertificate = (row: typeof certificates.$inferSelect): Certificate => ({
  id: row.id,
  code: row.code,
  studentId: row.studentId,
  studentName: row.studentName,
  courseTitle: row.courseTitle,
  issuedOn: row.issuedOn,
  revoked: row.revokedAt !== null,
});

const certificateNotFound = () =>
  new ProblemException(404, 'certificate_not_found', 'There is no certificate with this code');
