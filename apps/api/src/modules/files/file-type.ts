import { FILE_TYPES, type FileExtension } from '@coderog/contracts';

const startsWith = (start: Buffer, text: string, at = 0) =>
  start.toString('latin1', at, at + text.length) === text;

const isZip = (start: Buffer) => startsWith(start, 'PK\x03\x04');
/** No zero bytes and valid UTF-8, apart from a character cut off at the end. */
const isText = (start: Buffer) =>
  !start.includes(0) && !start.toString('utf8').slice(0, -1).includes('\uFFFD');
const isMp4 = (start: Buffer) => startsWith(start, 'ftyp', 4);

const CHECKS: Record<FileExtension, (start: Buffer) => boolean> = {
  pdf: (start) => startsWith(start, '%PDF-'),
  png: (start) => startsWith(start, '\x89PNG\r\n\x1a\n'),
  jpg: (start) => startsWith(start, '\xff\xd8\xff'),
  jpeg: (start) => startsWith(start, '\xff\xd8\xff'),
  gif: (start) => startsWith(start, 'GIF8'),
  webp: (start) => startsWith(start, 'RIFF') && startsWith(start, 'WEBP', 8),
  mp3: (start) => startsWith(start, 'ID3') || (start[0] === 0xff && (start[1]! & 0xe0) === 0xe0),
  m4a: isMp4,
  mp4: isMp4,
  webm: (start) => startsWith(start, '\x1a\x45\xdf\xa3'),
  docx: isZip,
  xlsx: isZip,
  pptx: isZip,
  zip: isZip,
  txt: isText,
  csv: isText,
};

/** Whether the content is what the name says. */
export const matchesType = (extension: FileExtension, start: Buffer): boolean =>
  CHECKS[extension](start);

/** Safe to open in the browser. The rest is saved, so a page or script can never run here. */
export const opensInline = (mimeType: string): boolean =>
  mimeType === FILE_TYPES.pdf || /^(image|audio|video)\//.test(mimeType);
