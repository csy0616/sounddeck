import { pool } from '../db/connection.js';

export const save = (userId, id, image) =>
  pool.execute('INSERT INTO covers (user_id, id, image) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE image = VALUES(image)', [userId, id, image]);

export async function find(userId, id) {
  const [[row]] = await pool.execute('SELECT image FROM covers WHERE user_id = ? AND id = ?', [userId, id]);
  return row?.image;
}

// 어떤 곡도 쓰지 않는 커버를 지운다. 되돌릴 때 필요한 처음 커버(extra의 origin)는 남긴다.
export const removeUnused = (userId) =>
  pool.execute('DELETE FROM covers WHERE user_id = ? AND id NOT IN (SELECT cover_id FROM tracks WHERE user_id = ? AND cover_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM tracks WHERE user_id = ? AND INSTR(extra, covers.id))', [userId, userId, userId]);
