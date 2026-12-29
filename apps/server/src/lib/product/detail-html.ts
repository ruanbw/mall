import sanitizeHtml from 'sanitize-html';

import { isSafeObjectKey, keyMatchesScene } from '../storage/policy.js';

/** 商品详情富文本：单字段最大字符数（入参为提交的 HTML 原文） */
export const MAX_DETAIL_HTML_LENGTH = 500_000;
/** 商品详情内图片数量上限（按 <img> 出现次数计） */
export const MAX_DETAIL_IMAGES = 100;

export class DetailHtmlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DetailHtmlValidationError';
  }
}

const IMG_TAG_PATTERN = /<img\b[^>]*>/gi;
const DATA_KEY_PATTERN = /\bdata-key="([^"]*)"/i;
const SRC_ATTRIBUTE_PATTERN = /\ssrc="[^"]*"/i;

/**
 * 允许的 CSS 颜色值：HEX / rgb(a) / hsl(a) 纯数字形式。
 * 不接受 var()/url()/表达式，保证详情 HTML 脱离后台主题变量也能安全展示。
 */
const COLOR_VALUE_PATTERN =
  /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([0-9.,%/\s]+\))$/i;
const TEXT_ALIGN_PATTERN = /^(?:left|right|center|justify)$/;
const TEXT_ALIGN_STYLES = { 'text-align': [TEXT_ALIGN_PATTERN] };

const ALLOWED_TAGS = [
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'del',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'hr',
  'i',
  'img',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  's',
  'span',
  'strong',
  'u',
  'ul',
];

const SANITIZE_OPTIONS = {
  allowedAttributes: {
    a: ['href', 'rel', 'target'],
    h1: ['style'],
    h2: ['style'],
    h3: ['style'],
    h4: ['style'],
    img: ['alt', 'data-key', 'title'],
    mark: ['data-color', 'style'],
    p: ['style'],
    span: ['style'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedStyles: {
    h1: TEXT_ALIGN_STYLES,
    h2: TEXT_ALIGN_STYLES,
    h3: TEXT_ALIGN_STYLES,
    h4: TEXT_ALIGN_STYLES,
    mark: {
      'background-color': [COLOR_VALUE_PATTERN],
      color: [/^inherit$/, COLOR_VALUE_PATTERN],
    },
    p: TEXT_ALIGN_STYLES,
    span: { color: [COLOR_VALUE_PATTERN] },
  },
  allowedTags: ALLOWED_TAGS,
  allowProtocolRelative: false,
  // 超过该深度的嵌套标签会被丢弃，避免恶意深层嵌套拖垮解析
  nestingLimit: 50,
  transformTags: {
    a: (tagName: string, attribs: Record<string, string>) => ({
      attribs: {
        ...(attribs.href ? { href: attribs.href } : {}),
        rel: 'noopener noreferrer nofollow',
        target: '_blank',
      },
      tagName,
    }),
    mark: (tagName: string, attribs: Record<string, string>) => {
      const dataColor = attribs['data-color'] ?? '';
      const next: Record<string, string> = { ...attribs };
      if (dataColor && COLOR_VALUE_PATTERN.test(dataColor)) {
        next['data-color'] = dataColor;
      } else {
        delete next['data-color'];
      }
      return { attribs: next, tagName };
    },
  },
};

export interface SanitizedDetailHtml {
  html: string;
  /** 去重后的详情图片 object key，供上传校验与存储回收使用 */
  imageKeys: string[];
}

/**
 * 从详情 HTML 中提取 <img data-key="..."> 引用的 object key（去重、保持出现顺序）。
 * 仅用于服务端清洗后的 HTML；读取回填地址与存储 GC 都以 data-key 为唯一依据。
 */
export function extractDetailImageKeys(html: string): string[] {
  const keys = new Set<string>();
  for (const tag of html.match(IMG_TAG_PATTERN) ?? []) {
    const key = DATA_KEY_PATTERN.exec(tag)?.[1] ?? '';
    if (key) {
      keys.add(key);
    }
  }
  return [...keys];
}

/**
 * 清洗商品详情富文本并校验图片引用。
 * - 只保留白名单标签/属性/样式；脚本、事件属性、外链图片（无入库 data-key）一律剔除。
 * - 图片必须使用 product_detail 上传场景的 object key，且原样保存为 data-key（不保存 src）。
 * - 清洗后若没有任何文字、图片或分割线，则归一化为空串。
 */
export function sanitizeDetailHtml(input: string): SanitizedDetailHtml {
  if (input.length > MAX_DETAIL_HTML_LENGTH) {
    throw new DetailHtmlValidationError(
      `商品详情内容过长（最多 ${MAX_DETAIL_HTML_LENGTH} 个字符）`,
    );
  }
  if (input.trim().length === 0) {
    return { html: '', imageKeys: [] };
  }

  const sanitized = sanitizeHtml(input, SANITIZE_OPTIONS).trim();
  const imageTags = sanitized.match(IMG_TAG_PATTERN) ?? [];
  if (imageTags.length > MAX_DETAIL_IMAGES) {
    throw new DetailHtmlValidationError(
      `商品详情图片最多 ${MAX_DETAIL_IMAGES} 张`,
    );
  }

  const imageKeys: string[] = [];
  for (const tag of imageTags) {
    const key = DATA_KEY_PATTERN.exec(tag)?.[1] ?? '';
    if (
      !key ||
      !isSafeObjectKey(key) ||
      !keyMatchesScene(key, 'product_detail')
    ) {
      throw new DetailHtmlValidationError(
        '商品详情图片必须先通过商品详情图库上传，请移除无效图片后重试',
      );
    }
    if (!imageKeys.includes(key)) {
      imageKeys.push(key);
    }
  }

  if (
    imageKeys.length === 0 &&
    !/<hr\b/i.test(sanitized) &&
    stripHtmlToText(sanitized).trim().length === 0
  ) {
    return { html: '', imageKeys: [] };
  }
  return { html: sanitized, imageKeys };
}

/**
 * 把清洗后的详情 HTML 输出为可展示 HTML：按 data-key 为每张图片补上当前存储地址。
 * 数据库不保存会随域名/存储配置变化的 src，读取时统一回填。
 */
export function renderDetailHtml(
  html: string,
  resolveUrl: (key: string) => string,
): string {
  if (html.length === 0) {
    return '';
  }
  return html.replaceAll(IMG_TAG_PATTERN, (tag) => {
    const key = DATA_KEY_PATTERN.exec(tag)?.[1] ?? '';
    if (!key) {
      return tag;
    }
    const url = resolveUrl(key);
    if (!url) {
      return tag;
    }
    const escapedUrl = escapeHtmlAttribute(url);
    return tag
      .replace(SRC_ATTRIBUTE_PATTERN, '')
      .replace(/^<img\b/i, () => `<img src="${escapedUrl}"`);
  });
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function stripHtmlToText(html: string): string {
  return sanitizeHtml(html, { allowedAttributes: {}, allowedTags: [] })
    .replaceAll('\u00A0', ' ')
    .replaceAll('\u200B', ' ');
}
