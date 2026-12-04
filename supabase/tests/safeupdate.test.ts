import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { SUPER, pool, q } from './helpers';

afterAll(async () => {
  await pool.end();
});

/**
 * Supabase carga la extensión pg-safeupdate, que rechaza todo UPDATE o DELETE
 * sin WHERE ("UPDATE requires a WHERE clause"). El PostgreSQL local de las
 * pruebas no la tiene, así que se revisa el código de cada función instalada.
 */
export function unsafeStatements(source: string): string[] {
  const code = source.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  const found: string[] = [];
  for (const m of code.matchAll(/\b(update|delete\s+from)\s+[\w.]+[^;]*;/gi)) {
    const before = code.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    // "for update", "for no key update", "on conflict … do update", "before/after update" (triggers).
    if (/(for|key|do|before|after|or|of|on)\s*$/.test(before)) continue;
    if (!/\bwhere\b/i.test(m[0])) found.push(m[0].replace(/\s+/g, ' ').slice(0, 120));
  }
  return found;
}

describe('compatibilidad con pg-safeupdate', () => {
  it('el detector reconoce un UPDATE sin WHERE', () => {
    expect(unsafeStatements('begin update _t set a = 1; update _t set a = 2 where id = 1; end')).toEqual(['update _t set a = 1;']);
    expect(unsafeStatements('insert into t values (1) on conflict (id) do update set a = 1;')).toEqual([]);
    expect(unsafeStatements('select * from t for no key update;')).toEqual([]);
    // La versión original de compute_ranking tenía el problema.
    const original = readFileSync(new URL('../migrations/20261203000003_engine.sql', import.meta.url), 'utf8');
    expect(unsafeStatements(original).length).toBeGreaterThan(0);
  });

  it('ninguna función de ZooClick tiene UPDATE o DELETE sin WHERE', async () => {
    const fns = await q<{ name: string; src: string }>(
      SUPER,
      `select n.nspname || '.' || p.proname as name, p.prosrc as src
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private')`,
    );
    expect(fns.length).toBeGreaterThan(20);
    const problems = fns.flatMap((f) => unsafeStatements(f.src).map((s) => `${f.name}: ${s}`));
    expect(problems).toEqual([]);
  });
});
