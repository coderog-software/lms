import type { PublicCertificate } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { useDay } from '../components/money';
import { QrCode } from '../components/QrCode';
import { Button, ErrorMessage, Field, Form, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';
import { useSite } from '../session';

/** Anyone with the code can see that a certificate is real, without signing in. */
export function CheckCertificate() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  return (
    <Page title={t('checkCertificate')}>
      <p className="mt-3 max-w-prose">{t('checkCertificateHint')}</p>
      <div className="max-w-sm">
        <Form
          onSubmit={() => void navigate(`/certificates/${encodeURIComponent(code.trim())}`)}
          submit={t('check')}
          busy={false}
          error={null}
        >
          <Field
            label={t('certificateCode')}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={40}
            required
          />
        </Form>
      </div>
    </Page>
  );
}

export default function Certificate() {
  const { t } = useTranslation();
  const { code = '' } = useParams();
  const { data, error, reload } = useLoad<PublicCertificate>(
    `/site/certificates/${encodeURIComponent(code)}`,
  );
  if (!data) {
    return (
      <Page key="loading" title={t('certificate')}>
        {error?.code === 'certificate_not_found' ? (
          <ErrorMessage error={error} />
        ) : (
          <LoadState error={error} reload={reload} />
        )}
        <p className="mt-4">
          <Link to="/certificates" className="underline">
            {t('checkCertificate')}
          </Link>
        </p>
      </Page>
    );
  }
  return (
    <Page key="ready" title={t('certificate')}>
      <p
        role="status"
        className={`mt-4 max-w-4xl rounded border p-3 print:hidden ${
          data.revoked
            ? 'border-red-300 bg-red-50 text-red-900'
            : 'border-green-300 bg-green-50 text-green-900'
        }`}
      >
        {t(data.revoked ? 'certificateRevoked' : 'certificateReal')}
      </p>
      <Paper certificate={data} />
      {!data.revoked && (
        <div className="mt-5 print:hidden">
          <Button onClick={() => window.print()}>{t('print')}</Button>
        </div>
      )}
    </Page>
  );
}

function Paper({ certificate }: { certificate: PublicCertificate }) {
  const { t } = useTranslation();
  const { site } = useSite();
  const day = useDay();
  const { logoUrl } = site.branding;
  return (
    <section
      aria-label={t('certificate')}
      className={`certificate mt-6 max-w-4xl print:max-w-none border-8 border-double border-(--brand) bg-white px-5 py-8 text-center sm:px-12 ${
        certificate.revoked ? 'print:hidden' : ''
      }`}
    >
      {logoUrl && <img src={logoUrl} alt="" className="mx-auto mb-3 size-20 object-contain" />}
      <p className="text-lg font-semibold break-words">{site.name}</p>
      <h2 className="mt-6 text-3xl font-bold text-balance break-words">
        <bdi>{certificate.title || t('certificateTitleUsual')}</bdi>
      </h2>
      <p className="mt-6">{t('certifies')}</p>
      <p className="mt-2 text-2xl font-semibold break-words">
        <bdi>{certificate.studentName}</bdi>
      </p>
      <p dir="auto" className="mx-auto mt-3 max-w-prose break-words whitespace-pre-line">
        {certificate.text || t('certificateTextUsual')}
      </p>
      <p className="mt-2 text-xl font-semibold break-words">
        <bdi>{certificate.courseTitle}</bdi>
      </p>
      <div className="mt-10 flex flex-wrap items-end justify-between gap-6 text-start">
        <div>
          <p className="text-sm text-slate-600">{t('date')}</p>
          <p>{day(certificate.issuedOn)}</p>
        </div>
        {certificate.signerName && (
          <div className="min-w-48 border-t border-slate-700 pt-2 text-center">
            <p className="font-semibold break-words">
              <bdi>{certificate.signerName}</bdi>
            </p>
            <p className="text-sm break-words">
              <bdi>{certificate.signerRole}</bdi>
            </p>
          </div>
        )}
        <div className="flex items-center gap-2">
          <QrCode
            text={`${location.origin}/certificates/${certificate.code}`}
            label={t('certificateQr')}
            className="size-24"
          />
          <div className="text-sm">
            <p className="text-slate-600">{t('certificateCode')}</p>
            <p dir="ltr" className="font-mono">
              {certificate.code}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
