import type { ReportSettings } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { ReportMenu } from '../../components/ReportMenu';
import { Button, Card, Field, Form, LoadState, Page, Success, TextArea } from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

export default function Settings() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<ReportSettings>('/report-settings');
  return (
    <Page title={t('reportSettings')}>
      <ReportMenu />
      {data ? <Edit initial={data} /> : <LoadState error={error} reload={reload} />}
    </Page>
  );
}

function Edit({ initial }: { initial: ReportSettings }) {
  const { t } = useTranslation();
  const [values, setValues] = useState(initial);
  const [done, setDone] = useState(false);
  const change = (part: Partial<ReportSettings>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { grades } = values;
  const changeGrade = (index: number, part: Partial<ReportSettings['grades'][number]>) =>
    change({ grades: grades.map((step, i) => (i === index ? { ...step, ...part } : step)) });
  const { run, ...state } = useAction(async () => {
    const sorted = [...grades].sort((a, b) => b.from - a.from);
    setValues(await api<ReportSettings>('PUT', '/report-settings', { ...values, grades: sorted }));
    setDone(true);
  });
  return (
    <Card>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <fieldset>
          <legend className="text-lg font-semibold">{t('gradeSteps')}</legend>
          <p className="mt-1 text-slate-700">{t('gradeStepsHint')}</p>
          {grades.map((step, index) => (
            <div
              key={index}
              role="group"
              aria-label={t('gradeNumber', { number: index + 1 })}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="w-24">
                <Field
                  label={t('gradeName')}
                  value={step.grade}
                  onChange={(event) => changeGrade(index, { grade: event.target.value })}
                  maxLength={10}
                  required
                />
              </div>
              <div className="w-28">
                <Field
                  label={t('gradeFrom')}
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={step.from}
                  onChange={(event) => changeGrade(index, { from: Number(event.target.value) })}
                  // Every result needs a grade.
                  disabled={index === grades.length - 1}
                  required
                />
              </div>
              {grades.length > 1 && index < grades.length - 1 && (
                <Button
                  aria-label={t('removeGrade', { name: step.grade })}
                  onClick={() => change({ grades: grades.filter((_, i) => i !== index) })}
                >
                  {t('remove')}
                </Button>
              )}
            </div>
          ))}
          {grades.length < 20 && (
            <div className="mt-4">
              <Button onClick={() => change({ grades: [{ grade: '', from: 100 }, ...grades] })}>
                {t('addGrade')}
              </Button>
            </div>
          )}
        </fieldset>
        <fieldset className="mt-8">
          <legend className="text-lg font-semibold">{t('certificates')}</legend>
          <p className="mt-1 text-slate-700">{t('certificateSettingsHint')}</p>
          <Field
            label={t('certificateHeading')}
            placeholder={t('certificateTitleUsual')}
            value={values.certificateTitle}
            onChange={(event) => change({ certificateTitle: event.target.value })}
            maxLength={100}
          />
          <TextArea
            label={t('certificateWords')}
            hint={t('certificateWordsHint')}
            placeholder={t('certificateTextUsual')}
            rows={3}
            value={values.certificateText}
            onChange={(event) => change({ certificateText: event.target.value })}
            maxLength={500}
          />
          <Field
            label={t('signerName')}
            value={values.signerName}
            onChange={(event) => change({ signerName: event.target.value })}
            maxLength={100}
          />
          <Field
            label={t('signerRole')}
            hint={t('signerRoleHint')}
            value={values.signerRole}
            onChange={(event) => change({ signerRole: event.target.value })}
            maxLength={100}
          />
        </fieldset>
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}
