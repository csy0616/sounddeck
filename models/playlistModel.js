import { pool } from '../db/connection.js';
import { time } from './values.js';

export async function findAll(userId) {
  const [[playlists], [items]] = await Promise.all([
    pool.execute('SELECT id, name, created_at, updated_at FROM playlists WHERE user_id = ?', [userId]),
    pool.execute('SELECT playlist_id, track_id FROM playlist_tracks WHERE user_id = ? ORDER BY playlist_id, position', [userId]),
  ]);
  const lists = new Map(playlists.map((p) => [p.id, { id: p.id, name: p.name, createdAt: p.created_at, updatedAt: p.updated_at, trackIds: [] }]));
  items.forEach((i) => lists.get(i.playlist_id)?.trackIds.push(i.track_id));
  return [...lists.values()];
}

// 더 새로운 정보가 이미 있으면 덮어쓰지 않는다. 이름과 곡 순서는 함께 바뀌어야 해서 트랜잭션으로 묶는다.
export async function save(userId, id, { name, trackIds, createdAt, updatedAt }) {
  const updated = time(updatedAt);
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const [[now]] = await db.execute('SELECT updated_at FROM playlists WHERE user_id = ? AND id = ? FOR UPDATE', [userId, id]);
    if (!now || now.updated_at <= updated) {
      await db.execute('INSERT INTO playlists (user_id, id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), updated_at = VALUES(updated_at)', [userId, id, name, time(createdAt), updated]);
      await db.execute('DELETE FROM playlist_tracks WHERE user_id = ? AND playlist_id = ?', [userId, id]);
      if (trackIds.length) await db.query('INSERT INTO playlist_tracks (user_id, playlist_id, position, track_id) VALUES ?', [trackIds.map((t, i) => [userId, id, i, t])]);
    }
    await db.commit();
  } catch (err) { await db.rollback(); throw err; } finally { db.release(); }
}

export const remove = (userId, id) => pool.execute('DELETE FROM playlists WHERE user_id = ? AND id = ?', [userId, id]);
