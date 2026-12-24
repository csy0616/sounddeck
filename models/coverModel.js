import { pool } from '../db/connection.js';

export const save = (userId, id, image) =>
  pool.execute('INSERT INTO covers (user_id, id, image) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE image = VALUES(image)', [userId, id, image]);

export async function find(userId, id) {
  const [[row]] = await pool.execute('SELECT image FROM covers WHERE user_id = ? AND id = ?', [userId, id]);
  return row?.image;
}

// 어떤 곡도 쓰지 않는 커버를 지운다.
export const removeUnused = (userId) =>
  pool.execute('DELETE FROM covers WHERE user_id = ? AND id NOT IN (SELECT cover_id FROM tracks WHERE user_id = ? AND cover_id IS NOT NULL)', [userId, userId]);
