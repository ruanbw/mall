import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';

import { attributeRoutes } from './attribute.js';
import { brandRoutes } from './brand.js';
import { categoryRoutes } from './category.js';
import { productItemRoutes } from './product.js';
import { searchAdminRoutes } from './search-admin.js';

/** 商品模块路由聚合器，挂载在 /api/product */
export const productRoutes = new Hono<AppEnv>();

productRoutes.route('/brands', brandRoutes);
productRoutes.route('/categories', categoryRoutes);
productRoutes.route('/attributes', attributeRoutes);
productRoutes.route('/products', productItemRoutes);
productRoutes.route('/search', searchAdminRoutes);
