import { videoEmbedUrl } from '@coderog/contracts';
import Markdown from 'markdown-to-jsx/react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';

const Anchor = ({ href, children }: ComponentProps<'a'>) => (
  <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="underline">
    {children}
  </a>
);

/** Without the id that the library adds, which could be the same as one of the page itself. */
const heading = (Tag: 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
  function Heading({ children }: ComponentProps<'h2'>) {
    return <Tag>{children}</Tag>;
  };

const OPTIONS = {
  disableParsingRawHTML: true,
  forceBlock: true,
  overrides: {
    a: Anchor,
    img: ({ src, alt }: ComponentProps<'img'>) => <Anchor href={src}>{alt || src}</Anchor>,
    // The page itself has the only first-level heading. Writers start with either # or ##.
    h1: heading('h2'),
    h2: heading('h2'),
    h3: heading('h3'),
    h4: heading('h4'),
    h5: heading('h5'),
    h6: heading('h6'),
  },
};

/**
 * Shows a lesson's text. HTML in it stays plain text. Pictures become links, because loading them
 * from other sites would tell those sites who reads the lesson.
 */
export function RichText({ text }: { text: string }) {
  return (
    <Markdown dir="auto" className="rich-text" options={OPTIONS}>
      {text}
    </Markdown>
  );
}

export function Video({ link, title }: { link: string; title: string }) {
  const { t } = useTranslation();
  const address = videoEmbedUrl(link);
  if (!address) return null;
  return (
    <iframe
      src={address}
      title={t('videoOf', { name: title })}
      loading="lazy"
      allow="fullscreen; picture-in-picture; encrypted-media"
      allowFullScreen
      // YouTube refuses to play without knowing which site shows the video.
      referrerPolicy="strict-origin-when-cross-origin"
      className="mt-6 aspect-video w-full rounded-lg bg-black"
    />
  );
}
