import pg from 'pg';

function postgresQueries(client) {
  const query = (sql, params) => {
    let index = 0;
    return client.query(sql.replace(/\?/g, () => `$${++index}`), params);
  };
  return {
    async get(sql, ...params) { return (await query(sql, params)).rows[0]; },
    async all(sql, ...params) { return (await query(sql, params)).rows; },
    async run(sql, ...params) { return query(sql, params); }
  };
}

export function postgresStorage(connectionString, pool = new pg.Pool({ connectionString, max: 2, idleTimeoutMillis: 10000 })) {
  return {
    ...postgresQueries(pool),
    async transaction(callback) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(726361)');
        const result = await callback(postgresQueries(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close() { return pool.end(); }
  };
}

export function sqliteStorage(database) {
  const queries = {
    async get(sql, ...params) { return database.prepare(sql).get(...params); },
    async all(sql, ...params) { return database.prepare(sql).all(...params); },
    async run(sql, ...params) { return database.prepare(sql).run(...params); }
  };
  let queue = Promise.resolve();
  return {
    async get(sql, ...params) { await queue; return queries.get(sql, ...params); },
    async all(sql, ...params) { await queue; return queries.all(sql, ...params); },
    async run(sql, ...params) { await queue; return queries.run(sql, ...params); },
    transaction(callback) {
      const operation = queue.then(async () => {
        database.exec('BEGIN');
        try {
          const result = await callback(queries);
          database.exec('COMMIT');
          return result;
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
      });
      queue = operation.catch(() => {});
      return operation;
    },
    close() { database.close(); }
  };
}
