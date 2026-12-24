// npm run db:init : schema.sql로 테이블을 만든다. 이미 있으면 그대로 둔다.
// npm run db:seed : seed.sql로 테스트 데이터를 넣는다. 개발용이다.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { dbConfig } from './connection.js';

const file = process.argv[2] === 'seed' ? 'seed.sql' : 'schema.sql';
if (file === 'seed.sql' && process.env.NODE_ENV === 'production') throw new Error('배포 서버에는 테스트 데이터를 넣지 않습니다.');
const connection = await mysql.createConnection({ ...dbConfig, multipleStatements: true });
await connection.query(await readFile(new URL(`./${file}`, import.meta.url), 'utf8'));
await connection.end();
console.log(`${dbConfig.database} 데이터베이스에 ${file}을 적용했습니다.`);
process.exit(0);
