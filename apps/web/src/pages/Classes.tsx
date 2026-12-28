import type { ClassSummary } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ClassList } from '../components/ClassList';
import { Button, Field, Page } from '../components/ui';
import { useMore } from '../hooks';

export default function Classes() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const [text, setText] = useState(search);
  const list = useMore<ClassSummary>(`/classes?search=${encodeURIComponent(search)}`);
  return (
    <Page title={t('classes')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('classesIntro')}</p>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setParams(text ? { search: text } : {});
        }}
      >
        <Field
          label={t('classOrCourse')}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit">{t('search')}</Button>
      </form>
      <ClassList list={list} empty={search ? t('nothingFound') : t('noClasses')} />
    </Page>
  );
}
