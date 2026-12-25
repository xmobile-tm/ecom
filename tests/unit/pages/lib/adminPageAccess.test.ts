import { adminNav } from '@/pages/components/admin/adminNav';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), 'src/pages/admin');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory()
      ? walk(full)
      : [full].filter((f) => f.endsWith('.page.tsx'));
  });

const toHref = (file: string) =>
  `/admin/${relative(root, file)
    .replace(/\\/g, '/')
    .replace(/\.page\.tsx$/, '')
    .replace(/(^|\/)index$/, '')}`.replace(/\/$/, '');

describe('every /admin page is guarded on the server', () => {
  const pages = walk(root).filter((f) => !f.includes('components'));

  it('finds the pages', () => {
    expect(pages.length).toBeGreaterThan(15);
  });

  it.each(pages.map((f) => [toHref(f), f]))('%s', (_href, file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).toMatch(/adminServerSideProps|adminAnalyticsServerProps/);
  });

  it('hides superuser-only sub-pages from admins, and only those', () => {
    adminNav
      .filter((g) => !g.superuserOnly)
      .flatMap((g) => g.items.flatMap((i) => i.children ?? []))
      .forEach(({ href, superuserOnly }) => {
        const file = pages.find((f) => toHref(f) === href) as string;
        expect(
          /adminServerSideProps\(true\)/.test(readFileSync(file, 'utf8')),
          href,
        ).toBe(Boolean(superuserOnly));
      });
  });

  it('System pages in the menu are the superuser-only ones', () => {
    const systemHrefs = adminNav
      .filter((g) => g.superuserOnly)
      .flatMap((g) => g.items.map((i) => i.href));
    systemHrefs.forEach((href) => {
      const file = pages.find((f) => toHref(f) === href);
      expect(file, href).toBeTruthy();
      expect(readFileSync(file as string, 'utf8')).toMatch(
        /adminServerSideProps\(true\)/,
      );
    });
  });
});
