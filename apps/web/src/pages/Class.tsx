import type { ClassDetail, ClassStudent, SessionDetail, Timetable } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { Announcements } from '../components/Announcements';
import { AddAssessment, AssessmentList } from '../components/AssessmentList';
import { ClassFields, type ClassInput, TimeFields } from '../components/ClassFields';
import { ExportPeriod } from '../components/Export';
import { PersonList } from '../components/PersonList';
import { Sessions } from '../components/Sessions';
import {
  Button,
  buttonStyle,
  Card,
  ConfirmButton,
  Details,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  More,
  Page,
  Success,
} from '../components/ui';
import { useAction, useLoad, useMore } from '../hooks';
import { wallClock, zoneName } from '../intl';

interface Props {
  group: ClassDetail;
  onChange: (group: ClassDetail) => void;
}
const DAY = 86_400_000;

export default function Class() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: group, error, reload, setData } = useLoad<ClassDetail>(`/classes/${id}`);
  if (!group) {
    return (
      <Page key="loading" title={t('classes')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={group.name}>
      <About group={group} onChange={setData} />
      {/* A changed timetable gives new sessions. */}
      <NextSessions
        key={JSON.stringify([group.slots, group.timeZone, group.status])}
        group={group}
      />
      <Students group={group} />
      <Card title={t('teachers')}>
        <PersonList
          people={group.teachers}
          path={`/classes/${id}/teachers`}
          candidates={group.can.manage ? `/classes/${id}/candidates?kind=teacher` : null}
          labels={{ none: t('noTeachers'), add: t('addTeachers') }}
          onAdd={(userId) => api('PUT', `/classes/${id}/teachers/${userId}`)}
          reload={reload}
        />
      </Card>
      {group.can.run && (
        <Card title={t('tasks')}>
          <AssessmentList query={`classId=${id}`} empty={t('noTasks')} />
          {group.status === 'active' && <AddAssessment courseId={group.courseId} classId={id} />}
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to={`/courses/${group.courseId}/grades?class=${id}`}
              className={buttonStyle('plain')}
            >
              {t('grades')}
            </Link>
            <Link
              to={`/comments?course=${group.courseId}&class=${id}`}
              className={buttonStyle('plain')}
            >
              {t('reportComments')}
            </Link>
          </div>
        </Card>
      )}
      {group.can.run && (
        <Card title={t('announcements')}>
          <Announcements classId={id} canWrite />
        </Card>
      )}
      {group.can.edit && <Settings group={group} onChange={setData} />}
    </Page>
  );
}

function About({ group, onChange }: Props) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { run, busy, error } = useAction(async (status: ClassDetail['status'] | 'delete') => {
    if (status === 'delete') {
      await api('DELETE', `/classes/${group.id}`);
      await navigate('/classes', { replace: true });
    } else {
      onChange(await api<ClassDetail>('PATCH', `/classes/${group.id}`, { status }));
    }
  });
  const date = (day: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(day),
    );
  const ended = group.status === 'ended';
  return (
    <Card>
      <Details
        items={[
          [
            t('course'),
            <Link to={`/courses/${group.courseId}`} className="underline">
              {group.courseTitle}
            </Link>,
          ],
          ...(group.orgUnitName ? [[t('place'), group.orgUnitName] as [string, string]] : []),
          [t('timeZone'), group.timeZone.replaceAll('_', ' ')],
          [t('firstDay'), date(group.startsOn)],
          ...(group.endsOn ? [[t('lastDay'), date(group.endsOn)] as [string, string]] : []),
          [
            t('meeting'),
            group.meeting.kind === 'provider'
              ? t('meeting.provider', { name: group.meetingState?.name ?? group.meeting.provider })
              : t(`meeting.${group.meeting.kind}`),
          ],
        ]}
      />
      {group.meetingState && !group.meetingState.ready && (
        <MissingMeeting group={group} onChange={onChange} />
      )}
      {ended && <p className="mt-4 font-medium">{t('classEnded')}</p>}
      {group.can.edit && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {ended ? (
            <Button disabled={busy} onClick={() => void run('active')}>
              {t('reopenClass')}
            </Button>
          ) : (
            <ConfirmButton label={t('endClass')} busy={busy} onConfirm={() => void run('ended')} />
          )}
          <ConfirmButton
            label={t('deleteClass')}
            busy={busy}
            onConfirm={() => void run('delete')}
          />
        </div>
      )}
      <ErrorMessage error={error} />
    </Card>
  );
}

/** The class was saved, but the service could not make its meeting. */
function MissingMeeting({ group, onChange }: Props) {
  const { t } = useTranslation();
  const { run, busy, error } = useAction(async () =>
    onChange(await api<ClassDetail>('POST', `/classes/${group.id}/meeting`)),
  );
  return (
    <div className="mt-4 rounded border border-amber-400 bg-amber-50 p-3">
      <p>{t('meetingMissing')}</p>
      {group.meetingState?.error && (
        <p className="mt-1 text-sm break-words">
          <bdi lang="en">{group.meetingState.error}</bdi>
        </p>
      )}
      {(group.can.edit || group.can.run) && (
        <div className="mt-2">
          <Button disabled={busy} onClick={() => void run()}>
            {t('tryAgain')}
          </Button>
        </div>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}

function NextSessions({ group }: { group: ClassDetail }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [now] = useState(Date.now);
  const { data, error, reload } = useLoad<Timetable>(
    `/timetable?classId=${group.id}&from=${new Date(now).toISOString()}&to=${new Date(
      now + 14 * DAY,
    ).toISOString()}`,
  );
  return (
    <Card title={t('nextSessions')}>
      {data ? <Sessions items={data.items} /> : <LoadState error={error} reload={reload} />}
      <Link to={`/timetable?class=${group.id}`} className="mt-3 inline-block py-2 underline">
        {t('otherWeeks')}
      </Link>
      {group.can.run &&
        group.status === 'active' &&
        (adding ? (
          <AddSession group={group} />
        ) : (
          <div className="mt-3">
            <Button onClick={() => setAdding(true)}>{t('addSession')}</Button>
          </div>
        ))}
    </Card>
  );
}

function AddSession({ group }: { group: ClassDetail }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [input, setInput] = useState(() => ({
    date: wallClock(new Date().toISOString(), group.timeZone).date,
    startTime: group.slots[0]?.startTime ?? '09:00',
    durationMinutes: group.slots[0]?.durationMinutes ?? 60,
  }));
  const { run, ...state } = useAction(async () => {
    const { id } = await api<SessionDetail>('POST', `/classes/${group.id}/sessions`, input);
    await navigate(`/sessions/${id}`);
  });
  return (
    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-4">
      <p>{t('clockOf', { zone: zoneName(group.timeZone) })}</p>
      <Form onSubmit={() => void run()} submit={t('addSession')} {...state}>
        <div className="grid gap-x-4 sm:grid-cols-3">
          <Field
            label={t('date')}
            type="date"
            value={input.date}
            onChange={(event) => setInput({ ...input, date: event.target.value })}
            required
          />
          <TimeFields value={input} onChange={(part) => setInput({ ...input, ...part })} />
        </div>
      </Form>
    </div>
  );
}

function Students({ group }: { group: ClassDetail }) {
  const { t } = useTranslation();
  const path = `/classes/${group.id}/students`;
  const list = useMore<ClassStudent>(`${path}?`);
  const { data, error, reload } = list;
  const change = (group.can.edit || group.can.enroll) && group.status === 'active';
  return (
    <Card title={t('students')}>
      {data ? (
        <PersonList
          people={data.items}
          path={path}
          candidates={change ? `/classes/${group.id}/candidates?kind=student` : null}
          labels={{ none: t('noStudents'), add: t('addStudents') }}
          onAdd={(userId) => api('POST', path, { userIds: [userId] })}
          reload={reload}
        >
          {(student) => (
            <p className="text-sm">{t('attendanceCounts', { ...student.attendance })}</p>
          )}
        </PersonList>
      ) : (
        <LoadState error={error} reload={reload} />
      )}
      <More list={list} />
      {group.can.run && (
        <ExportPeriod
          label={t('exportAttendance')}
          path={`/exports/attendance?classId=${group.id}&`}
        />
      )}
    </Card>
  );
}

function Settings({ group, onChange }: Props) {
  const { t } = useTranslation();
  const [input, setInput] = useState<ClassInput>({
    name: group.name,
    timeZone: group.timeZone,
    startsOn: group.startsOn,
    endsOn: group.endsOn,
    slots: group.slots,
    meeting: group.meeting,
  });
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    onChange(await api<ClassDetail>('PATCH', `/classes/${group.id}`, input));
    setDone(true);
  });
  return (
    <Card title={t('classDetails')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <ClassFields value={input} onChange={setInput} />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}
