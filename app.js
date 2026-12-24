import 'dotenv/config'; // 다른 파일이 환경 변수를 읽기 전에 가장 먼저 불러온다.
import path from 'node:path';
import express from 'express';
import indexRoutes from './routes/indexRoutes.js';
import authRoutes from './routes/authRoutes.js';
import libraryRoutes from './routes/libraryRoutes.js';
import { securityHeaders, sameOrigin } from './middleware/securityMiddleware.js';
import { sessions } from './middleware/sessionMiddleware.js';
import { apiNotFound, pageNotFound, errorHandler } from './middleware/errorMiddleware.js';

const root = import.meta.dirname;
const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(root, 'views'));
// Nginx 같은 프록시 뒤에서 돌릴 때만 .env에 TRUST_PROXY=1을 넣는다.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));

app.use(securityHeaders);
app.use(express.static(path.join(root, 'public')));
app.use('/', indexRoutes);

app.use('/api', sessions, sameOrigin, express.json({ limit: '1mb' }));
app.use('/api/auth', authRoutes);
app.use('/api', libraryRoutes);
app.use('/api', apiNotFound);

app.use(pageNotFound);
app.use(errorHandler);

const port = Number(process.env.PORT || 3000);
export const server = app.listen(port, () => console.log(`SoundDeck: http://localhost:${server.address().port}`));
