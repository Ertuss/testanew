import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results;
}

function extractImports(source: string): string[] {
  const matches: string[] = [];
  const re = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    if (m[1]) matches.push(m[1]);
  }
  return matches;
}

describe('Architecture forbidden dependencies (docs/architecture.md)', () => {
  it('Forbidden 1: packages/shared never imports three, ws, node:*, apps/client, or apps/server', () => {
    const files = collectTsFiles(path.join(rootDir, 'packages/shared/src'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const imports = extractImports(content);
      for (const spec of imports) {
        expect(spec, `Forbidden import "${spec}" in ${file}`).not.toMatch(
          /^(three|ws|node:|.*apps\/client|.*apps\/server)/,
        );
      }
      expect(content, `DOM global in ${file}`).not.toMatch(/\b(window|document)\./);
    }
  });

  it('Forbidden 2: apps/client and apps/server never import from each other', () => {
    const clientFiles = collectTsFiles(path.join(rootDir, 'apps/client/src'));
    const serverFiles = collectTsFiles(path.join(rootDir, 'apps/server/src'));
    expect(clientFiles.length).toBeGreaterThan(0);
    expect(serverFiles.length).toBeGreaterThan(0);

    for (const file of clientFiles) {
      const imports = extractImports(fs.readFileSync(file, 'utf8'));
      for (const spec of imports) {
        expect(spec, `Forbidden import "${spec}" in ${file}`).not.toMatch(
          /^(ws|node:|.*apps\/server)/,
        );
      }
    }

    for (const file of serverFiles) {
      const imports = extractImports(fs.readFileSync(file, 'utf8'));
      for (const spec of imports) {
        expect(spec, `Forbidden import "${spec}" in ${file}`).not.toMatch(
          /^(three|.*apps\/client)/,
        );
      }
    }
  });

  it('Forbidden 3: apps/server/src/sim never imports ws or Node HTTP/net modules', () => {
    const simFiles = collectTsFiles(path.join(rootDir, 'apps/server/src/sim'));
    expect(simFiles.length).toBeGreaterThan(0);

    for (const file of simFiles) {
      const imports = extractImports(fs.readFileSync(file, 'utf8'));
      for (const spec of imports) {
        expect(spec, `Forbidden import "${spec}" in ${file}`).not.toMatch(
          /^(ws|node:http|node:https|node:net)/,
        );
      }
    }
  });

  it('Forbidden 4 & XSS: apps/client/src/ui never imports three/scene and never uses innerHTML', () => {
    const uiFiles = collectTsFiles(path.join(rootDir, 'apps/client/src/ui'));
    expect(uiFiles.length).toBeGreaterThan(0);

    for (const file of uiFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const imports = extractImports(content);
      for (const spec of imports) {
        expect(spec, `Forbidden import "${spec}" in ${file}`).not.toMatch(
          /^(three|.*\/scene(\.js|\.ts)?$)/,
        );
      }
      expect(content, `Forbidden innerHTML usage in ${file}`).not.toMatch(/\.innerHTML\b/);
    }
  });
});
