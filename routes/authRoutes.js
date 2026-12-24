import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { me, register, login, logout } from '../controllers/authController.js';

const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: '시도가 너무 많아요. 15분 뒤에 다시 해 주세요.' } });

router.get('/me', me);
router.post('/register', limiter, register);
router.post('/login', limiter, login);
router.post('/logout', logout);

export default router;
