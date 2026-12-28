import type { Certificate, CertificateList, CourseStudent } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { useAction, useLoad, useMore } from '../hooks';
import { useDay } from './money';
import { Button, Card, Checkbox, ErrorMessage, Field, Form, LoadState, More } from './ui';

/** Certificates of one course, for the people who edit it. */
export function CourseCertificates({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const { data, error, reload, setData } = useLoad<CertificateList>(
    `/certificates?courseId=${courseId}`,
  );
  return (
    <Card title={t('certificates')}>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <>
          {data.items.length === 0 && <p>{t('noCertificates')}</p>}
          <ul className="divide-y divide-slate-200">
            {data.items.map((certificate) => (
              <Row
                key={certificate.id}
                certificate={certificate}
                onChange={(changed) =>
                  setData({
                    items: data.items.map((item) => (item.id === changed.id ? changed : item)),
                  })
                }
              />
            ))}
          </ul>
          {adding ? (
            <Give
              courseId={courseId}
              have={data.items.filter(({ revoked }) => !revoked).map(({ studentId }) => studentId)}
              onDone={(list) => {
                setAdding(false);
                setData(list);
              }}
            />
          ) : (
            <div className="mt-3">
              <Button onClick={() => setAdding(true)}>{t('giveCertificates')}</Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function Row({
  certificate,
  onChange,
}: {
  certificate: Certificate;
  onChange: (certificate: Certificate) => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const { run, ...state } = useAction(async () => {
    onChange(await api<Certificate>('POST', `/certificates/${certificate.id}/revoke`, { reason }));
    setAsking(false);
  });
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-0">
          <Link
            to={`/certificates/${certificate.code}`}
            className="inline-block py-1 font-medium break-words underline"
          >
            <bdi>{certificate.studentName}</bdi>
          </Link>
          <span className="block text-sm text-slate-600">
            {day(certificate.issuedOn)}
            {certificate.revoked && ` · ${t('revoked')}`}
          </span>
        </span>
        {!certificate.revoked && !asking && (
          <Button onClick={() => setAsking(true)}>{t('revoke')}</Button>
        )}
      </div>
      {asking && (
        <Form onSubmit={() => void run()} submit={t('revoke')} {...state}>
          <Field
            label={t('reasonForOffice')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={300}
            required
          />
        </Form>
      )}
    </li>
  );
}

function Give({
  courseId,
  have,
  onDone,
}: {
  courseId: string;
  have: (string | null)[];
  onDone: (list: CertificateList) => void;
}) {
  const { t } = useTranslation();
  const list = useMore<CourseStudent>(`/courses/${courseId}/students?`);
  const [chosen, setChosen] = useState<string[]>([]);
  const { run, busy, error } = useAction(async () => {
    onDone(await api<CertificateList>('POST', '/certificates', { courseId, studentIds: chosen }));
  });
  if (!list.data) return <LoadState error={list.error} reload={list.reload} />;
  const students = list.data.items.filter(({ id }) => !have.includes(id));
  return (
    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-4">
      <fieldset>
        <legend className="font-medium">{t('whoFinished')}</legend>
        {students.length === 0 && <p className="mt-2">{t('noStudents')}</p>}
        {students.map((student) => (
          <Checkbox
            key={student.id}
            label={
              <>
                <bdi>{student.displayName}</bdi>{' '}
                <span className="text-sm text-slate-600">
                  {t('lessonsDone', { done: student.completed, total: student.lessons })}
                </span>
              </>
            }
            checked={chosen.includes(student.id)}
            onChange={({ target }) =>
              setChosen(
                target.checked
                  ? [...chosen, student.id]
                  : chosen.filter((item) => item !== student.id),
              )
            }
          />
        ))}
      </fieldset>
      <More list={list} />
      <ErrorMessage error={error} />
      <div className="mt-4">
        <Button kind="main" disabled={busy || chosen.length === 0} onClick={() => void run()}>
          {t('giveChosen', { number: chosen.length })}
        </Button>
      </div>
    </div>
  );
}
