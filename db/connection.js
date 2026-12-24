// Node.js에서 MySQL에 연결하는 설정
import mysql from 'mysql2/promise';

export const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'sounddeck',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'sounddeck',
  charset: 'utf8mb4',
};
export const pool = mysql.createPool({ ...dbConfig, connectionLimit: 10 });
