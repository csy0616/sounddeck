import bcrypt from 'bcryptjs';
import * as userModel from '../models/userModel.js';
import { fail } from '../middleware/errorMiddleware.js';

const DUMMY = bcrypt.hashSync('not-a-real-password', 12);

function credentials({ email, password }) {
  const mail = String(email ?? '').trim().toLowerCase();
  const pw = String(password ?? '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) || mail.length > 255) throw fail(400, '이메일 주소를 확인해 주세요.');
  if (pw.length < 8) throw fail(400, '비밀번호는 8자 이상이어야 해요.');
  if (Buffer.byteLength(pw) > 72) throw fail(400, '비밀번호가 너무 길어요.'); // bcrypt는 72바이트까지만 본다.
  return { mail, pw };
}

// 로그인할 때 세션 번호를 새로 발급해 세션 고정 공격을 막는다.
const signIn = (req, user) => new Promise((resolve, reject) => {
  req.session.regenerate((err) => {
    if (err) return reject(err);
    req.session.user = user;
    return req.session.save((e) => (e ? reject(e) : resolve()));
  });
});

export const me = (req, res) => res.json({ user: req.session.user || null });

export async function register(req, res) {
  const { mail, pw } = credentials(req.body ?? {});
  const name = String(req.body.name ?? '').trim();
  if (!name || name.length > 40) throw fail(400, '이름을 40자 안으로 적어 주세요.');
  const hash = await bcrypt.hash(pw, 12);
  let id;
  try {
    id = await userModel.create({ email: mail, name, passwordHash: hash });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw fail(409, '이미 가입한 이메일이에요.');
    throw err;
  }
  const user = { id, name };
  await signIn(req, user);
  res.status(201).json({ user });
}

export async function login(req, res) {
  const { mail, pw } = credentials(req.body ?? {});
  const row = await userModel.findByEmail(mail);
  // 없는 이메일도 같은 시간이 걸리게 해서 가입 여부를 알 수 없게 한다.
  const ok = await bcrypt.compare(pw, row?.password_hash || DUMMY);
  if (!row || !ok) throw fail(401, '이메일이나 비밀번호가 맞지 않아요.');
  const user = { id: row.id, name: row.name };
  await signIn(req, user);
  res.json({ user });
}

export function logout(req, res, next) {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sounddeck.sid');
    return res.json({ ok: true });
  });
}
