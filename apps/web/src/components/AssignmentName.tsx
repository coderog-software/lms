import type { Assignment } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useSite } from '../session';

/** Such as "Teacher, Colombo". */
export function AssignmentName({ assignment }: { assignment: Assignment }) {
  const { t } = useTranslation();
  const { site } = useSite();
  const place = assignment.orgUnitName ?? t('wholeOrganization');
  return (
    <>
      <bdi>{assignment.preset ? t(`role.${assignment.preset}`) : assignment.roleName}</bdi>
      {site.type !== 'individual_tutor' && (
        <span className="text-slate-600">
          {' · '}
          <bdi>{place}</bdi>
        </span>
      )}
    </>
  );
}
