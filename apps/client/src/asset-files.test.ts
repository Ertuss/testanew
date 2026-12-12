/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ASSET_MANIFEST } from './assets.js';
import { AUDIO_FILES } from './audio.js';

/**
 * Spec 0005 AC-9: repodaki asset dosyaları tam olarak oyunun kullandıkları; her biri bir lisans
 * belgesinde kaynak URL, yazar ve CC0 ile listelenir; toplam boyut ≤ 80 MB.
 */
const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const ASSETS_DIR = join(PUBLIC_DIR, 'assets');
const LICENSE_DOCS = ['assets/LICENSE.md', 'assets/audio/LICENSE.txt'];
const MAX_TOTAL_BYTES = 80 * 1024 * 1024;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

/** `/assets/x/y.ext` biçiminde (manifest ve AUDIO_FILES ile aynı) yol. */
function servedPath(full: string): string {
  return `/${relative(PUBLIC_DIR, full).split(sep).join('/')}`;
}

const files = listFiles(ASSETS_DIR).map(servedPath);
const licensed = files.filter((f) => !LICENSE_DOCS.includes(f.slice(1)));
const used = [...ASSET_MANIFEST.map((e) => e.url), ...Object.values(AUDIO_FILES)];

/** Bir lisans belgesinde dosyayı adıyla anan girdi bloğu (madde başından bir sonraki maddeye kadar). */
function licenseEntryFor(file: string): string | null {
  const name = file.replace(/^\/assets\//, '');
  const base = name.split('/').pop()!;
  for (const doc of LICENSE_DOCS) {
    const text = readFileSync(join(PUBLIC_DIR, doc), 'utf8');
    const needle = doc.endsWith('LICENSE.md') ? `**${name}**` : base;
    const at = text.indexOf(needle);
    if (at < 0) continue;
    const blockStart = Math.max(text.lastIndexOf('\n- **', at), text.lastIndexOf('\n\n', at));
    const nextItem = [text.indexOf('\n- **', at + needle.length), text.indexOf('\n\n', at + needle.length)]
      .filter((i) => i >= 0)
      .reduce((a, b) => Math.min(a, b), text.length);
    return text.slice(Math.max(0, blockStart), nextItem);
  }
  return null;
}

describe('public asset files (spec 0005 AC-9)', () => {
  it('contains exactly the files the game uses: no unused candidates, nothing missing', () => {
    expect(new Set(used).size).toBe(used.length);
    expect([...licensed].sort()).toEqual([...used].sort());
  });

  it('keeps manifest byte counts equal to the real file sizes (progress weights)', () => {
    for (const entry of ASSET_MANIFEST) {
      expect({ url: entry.url, bytes: statSync(join(PUBLIC_DIR, entry.url)).size }).toEqual({
        url: entry.url,
        bytes: entry.bytes,
      });
    }
  });

  it.each(licensed)('lists %s in a license document with source URL, author and CC0', (file) => {
    const entry = licenseEntryFor(file);
    expect(entry, `${file} hiçbir lisans belgesinde yok`).not.toBeNull();
    expect(entry!).toMatch(/https:\/\/\S+/);
    expect(entry!).toMatch(/(Yazar|Author)\s*:\s*\S|\bby \S/);
    expect(entry!).toMatch(/CC0/);
  });

  it('stays within the 80 MB total budget', () => {
    const total = listFiles(ASSETS_DIR).reduce((sum, f) => sum + statSync(f).size, 0);
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
  });
});
