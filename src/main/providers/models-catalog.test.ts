/** @jest-environment node */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getModelsCatalog,
  reloadModelsCatalog,
  resolveModelsCatalogPath,
} from './models-catalog';

describe('models catalog', () => {
  const originalCwd = process.cwd();

  afterEach(() => {
    process.chdir(originalCwd);
    reloadModelsCatalog();
  });

  it('loads assets/models.json from the project root at runtime', () => {
    const catalogPath = resolveModelsCatalogPath();
    expect(catalogPath).toBe(
      path.resolve(originalCwd, 'assets', 'models.json'),
    );
    expect(fs.existsSync(catalogPath)).toBe(true);

    const catalog = getModelsCatalog();
    expect(Object.keys(catalog).length).toBeGreaterThan(0);
    expect(catalog.openai?.models).toBeTruthy();
  });

  it('reloads the catalog after the file changes', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'models-catalog-'));
    const assetsDir = path.join(tempRoot, 'assets');
    fs.mkdirSync(assetsDir);
    const catalogPath = path.join(assetsDir, 'models.json');
    fs.writeFileSync(
      catalogPath,
      JSON.stringify({ demo: { id: 'demo', name: 'Demo', models: {} } }),
    );

    process.chdir(tempRoot);
    reloadModelsCatalog();
    expect(getModelsCatalog().demo.name).toBe('Demo');

    fs.writeFileSync(
      catalogPath,
      JSON.stringify({ demo: { id: 'demo', name: 'Updated', models: {} } }),
    );
    expect(reloadModelsCatalog().demo.name).toBe('Updated');

    fs.rmSync(tempRoot, { recursive: true, force: true });
  });
});
