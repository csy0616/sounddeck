// 로그인한 사람만 지나갈 수 있다.
export function requireLogin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: '로그인이 필요해요.' });
  return next();
}
