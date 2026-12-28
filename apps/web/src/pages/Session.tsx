import {
  ATTENDANCE_MINUTES_BEFORE,
  ATTENDANCE_STATUSES,
  type AttendanceInput,
  type AttendanceStatus,
  type SessionDetail,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { TimeFields } from '../components/ClassFields';
import { JoinMeeting, SessionNotes, SessionTime } from '../components/Sessions';
import {
  Button,
  Card,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Success,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { wallClock, zoneName } from '../intl';

interface Props {
  session: SessionDetail;
  onChange: (session: SessionDetail) => void;
}

/** One lesson for the people who hold it. */
export default function Session() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const { data: session, error, reload, setData } = useLoad<SessionDetail>(`/sessions/${id}`);
  if (!session) {
    return (
      <Page key="loading" title={t('sessions')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full' });
  const taken = session.students.some(({ status }) => status);
  return (
    <Page key="ready" title={session.className}>
      <p className="mt-2 text-lg">{date.format(new Date(session.startsAt))}</p>
      <SessionTime session={session} />
      <SessionNotes session={session} />
      <p className="mt-2">
        <Link to={`/classes/${session.classId}`} className="inline-block py-2 underline">
          {t('backToCourse', { name: session.className })}
        </Link>
      </p>
      <JoinMeeting session={session} />
      {session.status === 'scheduled' && <Attendance session={session} onChange={setData} />}
      {!taken && <Change key={session.startsAt} session={session} onChange={setData} />}
    </Page>
  );
}

function Attendance({ session, onChange }: Props) {
  const { t } = useTranslation();
  const [marks, setMarks] = useState<Record<string, AttendanceStatus | null>>({});
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    const records = Object.entries(marks).map(([userId, status]) => ({ userId, status }));
    if (records.length > 0) {
      const input: AttendanceInput = { records };
      onChange(await api<SessionDetail>('PUT', `/sessions/${session.id}/attendance`, input));
      setMarks({});
    }
    setDone(true);
  });
  const [now] = useState(Date.now);
  if (session.students.length === 0) {
    return (
      <Card title={t('attendance')}>
        <p>{t('noStudents')}</p>
      </Card>
    );
  }
  if (Date.parse(session.startsAt) - now > ATTENDANCE_MINUTES_BEFORE * 60_000) {
    return (
      <Card title={t('attendance')}>
        <p>{t('attendanceLater')}</p>
      </Card>
    );
  }
  const markOf = (student: SessionDetail['students'][number]) =>
    student.id in marks ? marks[student.id] : student.status;
  const mark = (id: string, status: AttendanceStatus) => {
    setDone(false);
    setMarks((before) => ({ ...before, [id]: status }));
  };
  return (
    <Card title={t('attendance')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Button
          onClick={() => {
            for (const student of session.students) {
              if (!markOf(student)) mark(student.id, 'present');
            }
          }}
        >
          {t('restPresent')}
        </Button>
        <div className="mt-3 divide-y divide-slate-200">
          {session.students.map((student) => (
            <fieldset key={student.id} className="py-3">
              <legend className="float-start w-full font-medium break-words">
                <bdi>{student.displayName}</bdi>
              </legend>
              <div className="clear-both flex flex-wrap gap-x-5">
                {ATTENDANCE_STATUSES.map((status) => (
                  <label key={status} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name={student.id}
                      className="size-5 accent-(--brand)"
                      checked={markOf(student) === status}
                      onChange={() => mark(student.id, status)}
                    />
                    {t(`attendance.${status}`)}
                  </label>
                ))}
              </div>
              {markOf(student) && (
                <Button
                  aria-label={t('clearAttendance', { name: student.displayName })}
                  onClick={() => {
                    setDone(false);
                    setMarks((before) => ({ ...before, [student.id]: null }));
                  }}
                >
                  {t('clear')}
                </Button>
              )}
            </fieldset>
          ))}
        </div>
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

/** Cancel, move or delete it. Not once attendance shows that it took place. */
function Change({ session, onChange }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const path = `/sessions/${session.id}`;
  const [note, setNote] = useState('');
  const [time, setTime] = useState(() => {
    const { date, time: startTime } = wallClock(session.startsAt, session.timeZone);
    const length = Date.parse(session.endsAt) - Date.parse(session.startsAt);
    return { date, startTime, durationMinutes: length / 60_000 };
  });
  const cancel = useAction(async () =>
    onChange(await api<SessionDetail>('PUT', `${path}/cancellation`, { note })),
  );
  const move = useAction(async () =>
    onChange(await api<SessionDetail>('PUT', `${path}/time`, time)),
  );
  const other = useAction(async (what: 'restore' | 'delete') => {
    if (what === 'restore') {
      onChange(await api<SessionDetail>('DELETE', `${path}/cancellation`));
    } else {
      await api('DELETE', path);
      await navigate(`/classes/${session.classId}`, { replace: true });
    }
  });
  return (
    <Card title={t('changeSession')}>
      {session.status === 'cancelled' ? (
        <Button disabled={other.busy} onClick={() => void other.run('restore')}>
          {t('restoreSession')}
        </Button>
      ) : (
        <>
          <Form
            onSubmit={() => void move.run()}
            submit={t('moveSession')}
            busy={move.busy}
            error={move.error}
          >
            <p>{t('clockOf', { zone: zoneName(session.timeZone) })}</p>
            <div className="grid gap-x-4 sm:grid-cols-3">
              <Field
                label={t('date')}
                type="date"
                value={time.date}
                onChange={(event) => setTime({ ...time, date: event.target.value })}
                required
              />
              <TimeFields value={time} onChange={(part) => setTime({ ...time, ...part })} />
            </div>
          </Form>
          <hr className="mt-6 border-slate-200" />
          <Field
            label={t('reason')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
          />
          <div className="mt-4">
            <ConfirmButton
              label={t('cancelSession')}
              busy={cancel.busy}
              onConfirm={() => void cancel.run()}
            />
          </div>
          <ErrorMessage error={cancel.error} />
        </>
      )}
      {session.extra && (
        <div className="mt-4">
          <ConfirmButton
            label={t('deleteSession')}
            busy={other.busy}
            onConfirm={() => void other.run('delete')}
          />
        </div>
      )}
      <ErrorMessage error={other.error} />
    </Card>
  );
}
