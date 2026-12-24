import express, { Router } from 'express';
import { getLibrary } from '../controllers/libraryController.js';
import { saveTrack, deleteTrack } from '../controllers/trackController.js';
import { savePlaylist, deletePlaylist } from '../controllers/playlistController.js';
import { saveCover, getCover } from '../controllers/coverController.js';
import { requireLogin } from '../middleware/authMiddleware.js';
import { fail } from '../middleware/errorMiddleware.js';
import { isUuid } from '../models/values.js';

const router = Router();
router.use(requireLogin);
router.param('id', (req, res, next, id) => next(isUuid(id) ? undefined : fail(400, '잘못된 번호예요.')));

router.get('/library', getLibrary);
router.put('/tracks/:id', saveTrack);
router.delete('/tracks/:id', deleteTrack);
router.put('/playlists/:id', savePlaylist);
router.delete('/playlists/:id', deletePlaylist);
router.put('/covers/:id', express.raw({ type: 'image/jpeg', limit: '3mb' }), saveCover);
router.get('/covers/:id', getCover);

export default router;
