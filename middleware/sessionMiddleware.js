import session from 'express-session';
import mysqlSession from 'express-mysql-session';
import { pool } from '../db/connection.js';

const production = process.env.NODE_ENV === 'production';
if (production && !process.env.SESSION_SECRET) throw new Error('SESSION_SECRET을 .env에 넣어 주세요.');

const SessionStore = mysqlSession(session);

export const sessions = session({
  name: 'sounddeck.sid',
  secret: process.env.SESSION_SECRET || 'dev-only-secret',
  store: new SessionStore({ createDatabaseTable: false, clearExpired: true, schema: { tableName: 'sessions', columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' } } }, pool),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: production, maxAge: 1000 * 60 * 60 * 24 * 30 },
});
