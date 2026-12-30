import type { BillableList, Fee } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api';
import { CurrencySelect } from '../../components/choices';
import { AmountField, PercentField, readAmount, readPercent, today } from '../../components/money';
import { Button, Card, Field, Form, LoadState, Page, Select } from '../../components/ui';
import { useAction, useLoad } from '../../hooks';
import { DaysToPay, LessonLockSelect, MonthField } from './Fees';

type Course = BillableList['items'][number];

export default function NewFee() {
  const { t } = useTranslation();
  const [course, setCourse] = useState<Course | null>(null);
  return (
    <Page title={t('addFee')}>
      {course ? (
        <FeeForm course={course} onBack={() => setCourse(null)} />
      ) : (
        <ChooseCourse onChoose={setCourse} />
      )}
    </Page>
  );
}

function ChooseCourse({ onChoose }: { onChoose: (course: Course) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const { data, error, reload } = useLoad<BillableList>(
    `/finance/billable?search=${encodeURIComponent(search)}`,
  );
  return (
    <Card title={t('chooseCourse')}>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(text);
        }}
      >
        <Field
          label={t('courseTitle')}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit">{t('search')}</Button>
      </form>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-4">{t('nothingFound')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-200">
          {data.items.map((course) => (
            <li key={course.id} className="py-2">
              <button
                type="button"
                className="min-h-11 text-start underline"
                onClick={() => onChoose(course)}
              >
                <bdi>{course.title}</bdi>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function FeeForm({ course, onBack }: { course: Course; onBack: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [classId, setClassId] = useState(course.wholeCourse ? '' : (course.classes[0]?.id ?? ''));
  const [name, setName] = useState('');
  const [schedule, setSchedule] = useState<Fee['schedule']>('monthly');
  const [currency, setCurrency] = useState(course.currency);
  const [amount, setAmount] = useState('');
  const [taxRate, setTaxRate] = useState('0');
  const [dueDays, setDueDays] = useState('14');
  const [lessonLock, setLessonLock] = useState<Fee['lessonLock']>('never');
  const [firstMonth, setFirstMonth] = useState(today().slice(0, 7));
  const [lastMonth, setLastMonth] = useState('');
  const monthly = schedule === 'monthly';
  const { run, ...state } = useAction(async () => {
    await api<Fee>('POST', '/fees', {
      courseId: course.id,
      classId: classId || null,
      name,
      schedule,
      currency,
      amount: readAmount(amount, currency),
      taxRate: readPercent(taxRate),
      dueDays: Number(dueDays),
      lessonLock,
      startsOn: monthly ? `${firstMonth}-01` : today(),
      endsOn: monthly && lastMonth ? `${lastMonth}-01` : null,
    });
    await navigate('/finance/fees', { replace: true });
  });
  return (
    <Card>
      <p className="flex flex-wrap items-center gap-3">
        <span>
          {t('course')}: <bdi className="font-semibold">{course.title}</bdi>
        </span>
        <Button onClick={onBack}>{t('chooseAnotherCourse')}</Button>
      </p>
      <Form onSubmit={() => void run()} submit={t('addFee')} {...state}>
        {course.classes.length > 0 && (
          <Select
            label={t('whoPays')}
            value={classId}
            onChange={(event) => {
              const group = course.classes.find(({ id }) => id === event.target.value);
              setClassId(event.target.value);
              setCurrency(group?.currency ?? course.currency);
            }}
          >
            {course.wholeCourse && <option value="">{t('everyoneInCourse')}</option>}
            {course.classes.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
        )}
        <Field
          label={t('name')}
          hint={t('feeNameHint')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={200}
        />
        <Select
          label={t('howOften')}
          value={schedule}
          onChange={(event) => setSchedule(event.target.value as Fee['schedule'])}
        >
          <option value="monthly">{t('feeSchedule.monthly')}</option>
          <option value="once">{t('feeSchedule.once')}</option>
        </Select>
        <CurrencySelect value={currency} onChange={setCurrency} />
        <AmountField
          label={t('amount')}
          currency={currency}
          value={amount}
          onChange={setAmount}
          required
        />
        <PercentField
          label={t('tax')}
          hint={t('taxHint')}
          value={taxRate}
          onChange={setTaxRate}
          required
        />
        <DaysToPay value={dueDays} onChange={setDueDays} />
        <LessonLockSelect value={lessonLock} onChange={setLessonLock} />
        {monthly && (
          <>
            <MonthField
              label={t('firstMonth')}
              value={firstMonth}
              onChange={setFirstMonth}
              required
            />
            <MonthField
              label={t('lastMonth')}
              hint={t('noEndHint')}
              value={lastMonth}
              onChange={setLastMonth}
            />
          </>
        )}
        <p className="mt-4 text-slate-700">{t('newFeeHint')}</p>
      </Form>
    </Card>
  );
}
