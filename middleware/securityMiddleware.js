import helmet from 'helmet';

const production = process.env.NODE_ENV === 'production';

// 브라우저가 우리 파일만 실행하도록 보안 헤더를 붙인다.
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'wasm-unsafe-eval'"], // 템포 조절과 MP3 변환이 WebAssembly를 쓴다.
      workerSrc: ["'self'", 'blob:'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'data:', 'blob:'],
      upgradeInsecureRequests: production ? [] : null,
    },
  },
  strictTransportSecurity: production,
});

// 다른 사이트에서 몰래 보낸 요청(CSRF)을 막는다.
export function sameOrigin(req, res, next) {
  if (['GET', 'HEAD'].includes(req.method)) return next();
  const origin = req.get('origin');
  let host = null;
  try { host = origin && new URL(origin).host; } catch { /* 잘못된 Origin은 아래에서 거절된다. */ }
  if (origin && host !== req.get('host')) return res.status(403).json({ error: '허용되지 않은 요청이에요.' });
  return next();
}
