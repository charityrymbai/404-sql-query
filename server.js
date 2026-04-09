const path = require('path');
const express = require('express');
const { Pool } = require('pg');
require('dotenv').config({ quiet: true });

const app = express();
const port = process.env.PORT || 3000;

if (!process.env.DATABASE_URL) {
  console.warn('DATABASE_URL is not set. Configure it in your environment or .env before running queries.');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false },
  statement_timeout: 3000,
  query_timeout: 3000,
  idle_in_transaction_session_timeout: 3000,
});

const blockedKeywords = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'TRUNCATE',
  'GRANT',
  'REVOKE',
];

function normalizeQuery(query) {
  return query.replace(/\s+/g, ' ').trim();
}

function validateSelectQuery(rawQuery) {
  if (typeof rawQuery !== 'string' || !rawQuery.trim()) {
    return 'Query is required.';
  }

  const query = normalizeQuery(rawQuery);

  if (!/^select\b/i.test(query)) {
    return 'Only SELECT queries are allowed.';
  }

  if (query.includes(';')) {
    return 'Semicolons are not allowed.';
  }

  for (const keyword of blockedKeywords) {
    const pattern = new RegExp(`\\b${keyword}\\b`, 'i');
    if (pattern.test(query)) {
      return `Blocked keyword detected: ${keyword}`;
    }
  }

  return null;
}

function ensureLimit(query) {
  if (/\blimit\s+\d+\b/i.test(query)) {
    return query;
  }

  return `${query} LIMIT 50`;
}

async function logQuery(username, queryText) {
  try {
    await pool.query({
      text: 'INSERT INTO query_logs (username, query_text) VALUES ($1, $2)',
      values: [username, queryText],
      query_timeout: 3000,
    });
  } catch (error) {
    if (error.code !== '42P01') {
      console.error('Failed to log query:', error.message);
    }
  }
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.post('/run-query', async (req, res) => {
  const { username, query } = req.body || {};

  if (typeof username !== 'string' || !username.trim()) {
    return res.status(400).type('text/plain').send('Username is required.');
  }

  const validationError = validateSelectQuery(query);
  if (validationError) {
    return res.status(400).type('text/plain').send(validationError);
  }

  const safeQuery = ensureLimit(normalizeQuery(query));

  if (!process.env.DATABASE_URL) {
    return res.status(500).type('text/plain').send('DATABASE_URL is not configured on the server.');
  }

  try {
    const result = await pool.query({
      text: safeQuery,
      query_timeout: 3000,
    });

    await logQuery(username.trim(), safeQuery);

    return res.json({
      columns: result.fields.map((field) => field.name),
      rows: result.rows,
      rowCount: result.rowCount,
    });
  } catch (error) {
    return res.status(400).type('text/plain').send(error.message);
  }
});

app.listen(port, () => {
  console.log(`SQL runner listening on http://localhost:${port}`);
});
