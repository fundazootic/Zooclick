#!/usr/bin/env bash
# Levanta un PostgreSQL efímero, aplica el shim de Supabase + migraciones y ejecuta las pruebas de BD.
# Uso: bash scripts/test-db.sh [load|sim|migrate-only]
set -euo pipefail
cd "$(dirname "$0")/.."

PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
if [ -z "${PG_BIN}" ] || [ ! -x "${PG_BIN}/initdb" ]; then
  echo "No se encontró PostgreSQL local (initdb). Defina PG_BIN o instale postgresql." >&2
  exit 1
fi
PORT="${PGPORT_TEST:-54329}"
DATA_DIR="$(pwd)/.tmp/pgdata"
RUN_AS=""
if [ "$(id -u)" = "0" ]; then
  id -u postgres >/dev/null 2>&1 || useradd -m postgres
  RUN_AS="runuser -u postgres --"
fi

rm -rf "${DATA_DIR}"
mkdir -p "${DATA_DIR}"
[ -n "${RUN_AS}" ] && chown -R postgres "$(pwd)/.tmp"
${RUN_AS} "${PG_BIN}/initdb" -D "${DATA_DIR}" -U postgres -A trust >/dev/null
${RUN_AS} "${PG_BIN}/pg_ctl" -D "${DATA_DIR}" -o "-p ${PORT} -k /tmp -c max_connections=200 -c fsync=off -c wal_level=logical" -l "${DATA_DIR}/log.txt" -w start >/dev/null
trap '${RUN_AS} "${PG_BIN}/pg_ctl" -D "${DATA_DIR}" -m fast stop >/dev/null 2>&1 || true' EXIT

export PGHOST=127.0.0.1 PGPORT="${PORT}" PGUSER=postgres PGDATABASE=zooclick_test
"${PG_BIN}/psql" -q -d postgres -c "create database zooclick_test" >/dev/null
"${PG_BIN}/psql" -q -v ON_ERROR_STOP=1 -f supabase/tests/shim.sql >/dev/null
for f in supabase/migrations/*.sql; do
  echo "Aplicando ${f}"
  "${PG_BIN}/psql" -q -v ON_ERROR_STOP=1 -f "${f}" >/dev/null
done

if [ "${1:-}" = "load" ]; then
  npx tsx supabase/tests/load/load-test.ts
elif [ "${1:-}" = "sim" ]; then
  npx tsx supabase/tests/load/event-sim.ts
elif [ "${1:-}" = "migrate-only" ]; then
  echo "Migraciones aplicadas correctamente."
else
  npx vitest run --config vitest.db.config.ts
fi
