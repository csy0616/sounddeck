import * as trackModel from '../models/trackModel.js';
import * as playlistModel from '../models/playlistModel.js';

// 로그인한 사용자의 곡 정보와 플레이리스트를 한 번에 보낸다.
export async function getLibrary(req, res) {
  const { id } = req.session.user;
  const [tracks, playlists] = await Promise.all([trackModel.findAll(id), playlistModel.findAll(id)]);
  res.json({ tracks, playlists });
}
