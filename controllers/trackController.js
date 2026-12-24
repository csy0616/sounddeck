import * as trackModel from '../models/trackModel.js';
import * as coverModel from '../models/coverModel.js';

export async function saveTrack(req, res) {
  await trackModel.save(req.session.user.id, req.params.id, req.body ?? {});
  res.json({ ok: true });
}

export async function deleteTrack(req, res) {
  await trackModel.remove(req.session.user.id, req.params.id);
  await coverModel.removeUnused(req.session.user.id);
  res.json({ ok: true });
}
