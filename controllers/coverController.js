import * as coverModel from '../models/coverModel.js';
import { fail } from '../middleware/errorMiddleware.js';

export async function saveCover(req, res) {
  if (!Buffer.isBuffer(req.body) || req.body[0] !== 0xff || req.body[1] !== 0xd8) throw fail(400, 'JPEG 이미지만 저장할 수 있어요.');
  await coverModel.save(req.session.user.id, req.params.id, req.body);
  res.json({ ok: true });
}

export async function getCover(req, res) {
  const image = await coverModel.find(req.session.user.id, req.params.id);
  if (!image) throw fail(404, '커버가 없어요.');
  res.type('image/jpeg').set('Cache-Control', 'private, max-age=31536000, immutable').send(image);
}
