import { pool } from '../db/connection.js';

export async function create({ email, name, passwordHash }) {
  const [result] = await pool.execute('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)', [email, name, passwordHash]);
  return result.insertId;
}

export async function findByEmail(email) {
  const [[row]] = await pool.execute('SELECT id, name, password_hash FROM users WHERE email = ?', [email]);
  return row;
}
