import { pool } from '../db/connection.js';
import { isUuid, time } from './values.js';

// 화면에서 쓰는 이름과 DB 열 이름, 최대 길이
const TEXT = {
  title: ['title', 255], artist: ['artist', 255], album: ['album', 255], albumArtist: ['album_artist', 255], genre: ['genre', 100], composer: ['composer', 255],
  date: ['release_date', 20], trackNo: ['track_no', 10], trackTotal: ['track_total', 10], disc: ['disc_no', 10], discTotal: ['disc_total', 10], catalogNo: ['catalog_no', 100], lyrics: ['lyrics', 200000],
};
const COLUMNS = [...Object.values(TEXT).map(([c]) => c), 'duration', 'audio_id', 'cover_id', 'extra', 'added_at', 'updated_at'];
const uuidOrNull = (v) => (isUuid(v) ? v : null);

function toRow(t) {
  return [
    ...Object.entries(TEXT).map(([key, [, max]]) => String(t[key] ?? '').slice(0, max)),
    Number.isFinite(t.duration) ? t.duration : 0, uuidOrNull(t.audioId), uuidOrNull(t.coverId),
    JSON.stringify({ studio: t.studio ?? null, demo: t.demo ?? null, origin: t.origin ?? null }), time(t.addedAt), time(t.updatedAt),
  ];
}
function toTrack(row) {
  const t = { id: row.id, duration: row.duration, audioId: row.audio_id, coverId: row.cover_id, addedAt: row.added_at, updatedAt: row.updated_at, ...JSON.parse(row.extra || '{}') };
  for (const [key, [column]] of Object.entries(TEXT)) t[key] = row[column] ?? '';
  return t;
}

// 더 새로운 정보가 이미 있으면 덮어쓰지 않는다. MySQL은 SET을 왼쪽부터 적용하므로 updated_at을 맨 뒤에 둔다.
const newer = (c) => `${c} = IF(VALUES(updated_at) >= updated_at, VALUES(${c}), ${c})`;
const UPSERT = `INSERT INTO tracks (user_id, id, ${COLUMNS.join(', ')}) VALUES (${Array(COLUMNS.length + 2).fill('?').join(', ')})
  ON DUPLICATE KEY UPDATE ${COLUMNS.map(newer).join(', ')}`;

export async function findAll(userId) {
  const [rows] = await pool.execute('SELECT * FROM tracks WHERE user_id = ?', [userId]);
  return rows.map(toTrack);
}

export const save = (userId, id, track) => pool.execute(UPSERT, [userId, id, ...toRow(track)]);

export const remove = (userId, id) => pool.execute('DELETE FROM tracks WHERE user_id = ? AND id = ?', [userId, id]);
