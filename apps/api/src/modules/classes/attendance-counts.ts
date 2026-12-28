import type { AttendanceCounts } from '@coderog/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { attendanceRecords, classSessions } from '../../database/schema.js';
import type { TenantTransaction } from '../tenancy/index.js';

/** Counts attendance for these people in these classes, with one query. */
export async function attendanceCounts(
  tx: TenantTransaction,
  { classIds, userIds }: { classIds: string[]; userIds: string[] },
): Promise<(classId: string, userId: string) => AttendanceCounts> {
  const found = new Map<string, AttendanceCounts>();
  const empty = () => ({ present: 0, late: 0, absent: 0, excused: 0 });
  if (classIds.length > 0 && userIds.length > 0) {
    const rows = await tx
      .select({
        classId: classSessions.classId,
        userId: attendanceRecords.userId,
        status: attendanceRecords.status,
        total: sql<number>`count(*)::int`,
      })
      .from(attendanceRecords)
      .innerJoin(classSessions, eq(classSessions.id, attendanceRecords.sessionId))
      .where(
        and(inArray(classSessions.classId, classIds), inArray(attendanceRecords.userId, userIds)),
      )
      .groupBy(classSessions.classId, attendanceRecords.userId, attendanceRecords.status);
    for (const { classId, userId, status, total } of rows) {
      const key = `${classId} ${userId}`;
      found.set(key, { ...(found.get(key) ?? empty()), [status]: total });
    }
  }
  return (classId, userId) => found.get(`${classId} ${userId}`) ?? empty();
}
