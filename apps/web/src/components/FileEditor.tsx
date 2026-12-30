import { FILE_TYPES, type FileInfo } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction } from '../hooks';
import { uploadFile } from '../upload';
import { FileList } from './FileList';
import { ConfirmButton, ErrorMessage, Field } from './ui';

/** Files with buttons to add and remove them. */
export function FileEditor({
  owner,
  files,
  onChange,
}: {
  /** What they belong to, such as `/lessons/…`. */
  owner: string;
  files: FileInfo[];
  onChange: (files: FileInfo[]) => void;
}) {
  const { t } = useTranslation();
  const [percent, setPercent] = useState<number | null>(null);
  const upload = useAction(async (chosen: File) => {
    setPercent(0);
    try {
      const file = await uploadFile(owner, chosen, setPercent);
      onChange([...files, file]);
    } finally {
      setPercent(null);
    }
  });
  const remove = useAction(async (file: FileInfo) => {
    await api('DELETE', `/files/${file.id}`);
    onChange(files.filter(({ id }) => id !== file.id));
  });
  return (
    <>
      <FileList
        files={files}
        action={(file) => (
          <ConfirmButton
            label={t('remove')}
            busy={remove.busy || upload.busy}
            onConfirm={() => void remove.run(file)}
          />
        )}
      />
      <ErrorMessage error={remove.error} />
      <Field
        label={t('addFile')}
        hint={t('fileHint')}
        type="file"
        accept={Object.keys(FILE_TYPES)
          .map((ending) => `.${ending}`)
          .join()}
        disabled={upload.busy}
        onChange={({ target }) => {
          const [file] = target.files ?? [];
          // Choosing the same file again must work after an error.
          target.value = '';
          if (file) void upload.run(file);
        }}
      />
      <div role="status">
        {percent !== null && (
          <div className="mt-3">
            {/* The server checks the file once it has all of it, which can take some seconds. */}
            <p>{percent < 100 ? t('uploading', { percent }) : t('checkingFile')}</p>
            <progress
              aria-label={t('uploading', { percent })}
              className="h-2 w-full"
              value={percent}
              max={100}
            />
          </div>
        )}
      </div>
      <ErrorMessage error={upload.error} />
    </>
  );
}
