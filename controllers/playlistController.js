import * as playlistModel from '../models/playlistModel.js';
import { isUuid } from '../models/values.js';
import { fail } from '../middleware/errorMiddleware.js';

export async function savePlaylist(req, res) {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim().slice(0, 80);
  if (!name) throw fail(400, '플레이리스트 이름을 적어 주세요.');
  const trackIds = (Array.isArray(body.trackIds) ? body.trackIds : []).filter(isUuid).slice(0, 10000);
  await playlistModel.save(req.session.user.id, req.params.id, { name, trackIds, createdAt: body.createdAt, updatedAt: body.updatedAt });
  res.json({ ok: true });
}

export async function deletePlaylist(req, res) {
  await playlistModel.remove(req.session.user.id, req.params.id);
  res.json({ ok: true });
}
