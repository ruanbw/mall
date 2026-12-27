// 在此定义 Drizzle 表结构，例如：
//
// import { pgTable, serial, text } from 'drizzle-orm/pg-core';
//
// export const users = pgTable('users', {
//   id: serial('id').primaryKey(),
//   name: text('name').notNull(),
// });
//
// 定义或修改表后，运行 pnpm -F @vben/server db:generate 生成迁移 SQL。

export type AppSchema = Record<string, never>;
