import { useEffect, useRef, useState } from 'react';
import { parse } from 'monaco-editor/base/common/marked/marked.js';
import purifier from 'monaco-editor/base/browser/dompurify/dompurify.js';
import { workspaceRequest } from '@twist/client';
import { routes } from '@twist/core';
import { useLocale } from '@twist/i18n';
import './markdown.css';

function webLink(value: string) {
  if (!/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch {}
}

function projectPath(page: string, value: string) {
  if (!value || /^[a-z][\w+.-]*:|^\/\//i.test(value)) return;
  const parts = value.startsWith('/') ? [] : page.split('/').slice(0, -1);
  let decoded: string;
  try { decoded = decodeURIComponent(value.split(/[?#]/)[0]!); } catch { return; }
  if (!decoded || /[\\:\0]/.test(decoded)) return;
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else {
      if (part.startsWith('.') || part === 'node_modules') return;
      parts.push(part);
    }
  }
  return parts.join('/');
}

function render(text: string) {
  // Parse in an inert template so source markup cannot load assets before sanitization.
  const template = document.createElement('template');
  template.innerHTML = parse(text, { async: false, gfm: true });
  return purifier.sanitize(template.content, {
    RETURN_DOM_FRAGMENT: true, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'em', 'strong', 'b', 'i', 'del', 's', 'hr',
      'ul', 'ol', 'li', 'blockquote', 'br', 'pre', 'code', 'kbd', 'a', 'img', 'table', 'thead', 'tbody',
      'tr', 'th', 'td', 'sup', 'sub', 'details', 'summary', 'input'],
    ALLOWED_ATTR: ['src', 'href', 'alt', 'title', 'align', 'start', 'checked', 'type'],
  });
}

export default function MarkdownView({ id, path, text, open }: {
  id: number; path: string; text: string; open: (path: string) => void;
}) {
  const { t } = useLocale();
  const article = useRef<HTMLElement>(null);
  const [error, fail] = useState(false);
  const navigate = useRef(open);
  useEffect(() => { navigate.current = open; }, [open]);
  useEffect(() => {
    const root = article.current!;
    const controller = new AbortController();
    const { signal } = controller;
    try {
      const content = render(text);
      for (const block of content.querySelectorAll('pre,table')) block.classList.add('custom-scrollbar');
      const headings = new Map<string, Element>();
      for (const heading of content.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
        const slug = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '').replace(/\s/g, '-');
        let name = slug;
        for (let n = 1; headings.has(name); n++) name = slug + '-' + n;
        headings.set(name, heading);
      }
      for (const input of content.querySelectorAll('input')) {
        if (input.type !== 'checkbox') input.remove();
        else input.disabled = true;
      }
      for (const link of content.querySelectorAll('a')) {
        const value = link.getAttribute('href')?.trim() ?? '';
        link.removeAttribute('href');
        const external = webLink(value);
        if (external) {
          link.href = external;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          continue;
        }
        const file = projectPath(path, value);
        let target: Element | undefined;
        if (value.startsWith('#')) {
          try { target = headings.get(decodeURIComponent(value.slice(1))); } catch {}
        }
        if (!file && !target) continue;
        link.setAttribute('role', 'link');
        link.tabIndex = 0;
        link.title = value;
        link.onclick = () => {
          if (target) target.scrollIntoView({ block: 'nearest' });
          else if (file) navigate.current(file);
        };
        link.onkeydown = event => { if (event.key === 'Enter') link.click(); };
      }
      for (const image of content.querySelectorAll('img')) {
        const value = image.getAttribute('src')?.trim() ?? '';
        image.removeAttribute('src');
        image.referrerPolicy = 'no-referrer';
        const external = webLink(value);
        if (external) {
          image.src = external;
          continue;
        }
        const file = projectPath(path, value);
        if (!file) continue;
        void workspaceRequest<{ src: string }>(routes.files, id, { action: 'markdownImage', path: file }, signal)
          .then(({ src }) => { if (!signal.aborted) image.src = src; })
          .catch(() => { if (!signal.aborted) image.title = t('fileFailed'); });
      }
      root.replaceChildren(content);
      fail(false);
    } catch {
      root.replaceChildren();
      fail(true);
    }
    return () => controller.abort();
  }, [id, path, text, t]);
  return <>
    {error && <p role="alert" className="error p-2">{t('markdownError')}</p>}
    <article ref={article} className="markdown-view custom-scrollbar" aria-label={t('markdownPreview')} />
  </>;
}
