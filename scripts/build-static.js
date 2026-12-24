// 서버 없이 열리는 체험판을 dist/에 만든다. (로그인만 빠지고 나머지는 같다)
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import ejs from 'ejs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
cpSync('public', 'dist', { recursive: true });
writeFileSync('dist/index.html', await ejs.renderFile('views/index.ejs', { base: '', hasServer: false }));
console.log('dist/에 체험판을 만들었습니다.');
