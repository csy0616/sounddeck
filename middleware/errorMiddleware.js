// 컨트롤러에서 throw fail(400, '안내 문구')로 쓰면 아래 errorHandler가 응답을 만든다.
export const fail = (status, message) => Object.assign(new Error(message), { status });

export const apiNotFound = (req, res) => res.status(404).json({ error: '없는 주소예요.' });
export const pageNotFound = (req, res) => res.status(404).send('페이지를 찾을 수 없어요.');

export function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? '서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요.' : err.expose && err.type ? '보낸 내용을 읽을 수 없어요.' : err.message });
}
