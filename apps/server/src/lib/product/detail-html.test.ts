import { describe, expect, it } from 'vitest';

import {
  DetailHtmlValidationError,
  extractDetailImageKeys,
  MAX_DETAIL_IMAGES,
  renderDetailHtml,
  sanitizeDetailHtml,
} from './detail-html.js';

const KEY_A =
  'public/product-details/11111111-1111-4111-8111-111111111111.webp';
const KEY_B = 'public/product-details/22222222-2222-4222-8222-222222222222.jpg';

describe('sanitizeDetailHtml', () => {
  it('normalizes empty content to an empty string', () => {
    expect(sanitizeDetailHtml('')).toEqual({ html: '', imageKeys: [] });
    expect(sanitizeDetailHtml('   ')).toEqual({ html: '', imageKeys: [] });
    expect(sanitizeDetailHtml('<p></p><p><br></p>')).toEqual({
      html: '',
      imageKeys: [],
    });
  });

  it('keeps the formatting produced by the editor', () => {
    const html = [
      '<h2 style="text-align: center;">旗舰手机</h2>',
      '<p>支持 <strong>5G</strong>、<em>防水</em>、<u>快充</u>、<s>旧款</s>、<code>NFC</code>。</p>',
      '<ul><li>第一项</li><li>第二项</li></ul>',
      '<ol><li>步骤一</li></ol>',
      '<blockquote><p>引用</p></blockquote>',
      '<pre><code>console.log(1)</code></pre>',
      '<hr>',
      '<p><a href="https://example.com/a?b=1&amp;c=2">查看</a></p>',
    ].join('');
    const result = sanitizeDetailHtml(html);
    expect(result.html).toContain(
      '<h2 style="text-align:center">旗舰手机</h2>',
    );
    expect(result.html).toContain('<strong>5G</strong>');
    expect(result.html).toContain('<em>防水</em>');
    expect(result.html).toContain('<u>快充</u>');
    expect(result.html).toContain('<s>旧款</s>');
    expect(result.html).toContain('<ul><li>第一项</li><li>第二项</li></ul>');
    expect(result.html).toContain('<ol><li>步骤一</li></ol>');
    expect(result.html).toContain('<blockquote><p>引用</p></blockquote>');
    expect(result.html).toContain('<pre><code>console.log(1)</code></pre>');
    expect(result.html).toContain('<hr');
    expect(result.html).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(result.html).toContain('rel="noopener noreferrer nofollow"');
    expect(result.html).toContain('target="_blank"');
    expect(result.imageKeys).toEqual([]);
  });

  it('preserves allowed text colors and highlights only', () => {
    const result = sanitizeDetailHtml(
      '<p><span style="color: #e11d48">红字</span><mark data-color="#fef08a" style="background-color: #fef08a; color: inherit">高亮</mark></p>',
    );
    expect(result.html).toContain('color:#e11d48');
    expect(result.html).toContain('红字');
    expect(result.html).toContain('background-color:#fef08a');
    expect(result.html).toContain('高亮');
    expect(result.html).toContain('data-color="#fef08a"');
  });

  it('drops scripts, event handlers, embeds and dangerous styles/links', () => {
    const result = sanitizeDetailHtml(
      [
        '<script>alert(1)</script>',
        '<style>body{display:none}</style>',
        '<iframe src="https://evil.example"></iframe>',
        '<p onclick="alert(1)" class="x" data-x="1">段落</p>',
        '<p style="text-align: center; background-image: url(javascript:alert(1)); position: fixed">对齐</p>',
        '<span style="color: var(--x); background-color: red">颜色</span>',
        '<a href="javascript:alert(1)">坏链接</a>',
        '<a href="data:text/html,<script>alert(1)</script>">坏链接2</a>',
      ].join(''),
    );
    expect(result.html).not.toMatch(
      /script|onerror|onclick|iframe|alert|javascript:|position|url\(/i,
    );
    expect(result.html).not.toContain('class=');
    expect(result.html).not.toContain('data-x=');
    expect(result.html).toContain('text-align:center');
    expect(result.html).toContain('段落');
    expect(result.html).toContain('对齐');
    expect(result.html).toContain('颜色');
    expect(result.html).toContain('rel="noopener noreferrer nofollow"');
    // 带事件属性的外链图片不可被当作详情图片，直接拒绝
    expect(() =>
      sanitizeDetailHtml('<img src="x" onerror="alert(1)">'),
    ).toThrow(DetailHtmlValidationError);
  });

  it('accepts detail images by object key and strips their src', () => {
    const result = sanitizeDetailHtml(
      `<p>外观</p><img src="https://cdn.example/x.webp" data-key="${KEY_A}" alt="正面图" class="vben-tiptap__image"><img data-key="${KEY_B}" alt="">`,
    );
    expect(result.imageKeys).toEqual([KEY_A, KEY_B]);
    expect(result.html).not.toContain('src=');
    expect(result.html).not.toContain('cdn.example');
    expect(result.html).not.toContain('class=');
    expect(result.html).toContain(`data-key="${KEY_A}"`);
    expect(result.html).toContain('alt="正面图"');
  });

  it('rejects images without an uploaded product_detail key', () => {
    expect(() =>
      sanitizeDetailHtml('<p>x</p><img src="https://cdn.example/a.png">'),
    ).toThrow(DetailHtmlValidationError);
    expect(() =>
      sanitizeDetailHtml('<img data-key="public/products/abc.png">'),
    ).toThrow(/商品详情图片/);
    expect(() =>
      sanitizeDetailHtml(
        '<img data-key="public/product-details/../../secret.png">',
      ),
    ).toThrow(DetailHtmlValidationError);
  });

  it('deduplicates image keys while counting every image tag', () => {
    const html = `<img data-key="${KEY_A}"><p>说明</p><img data-key="${KEY_A}">`;
    const result = sanitizeDetailHtml(html);
    expect(result.imageKeys).toEqual([KEY_A]);
    expect(result.html.match(/<img/g)).toHaveLength(2);
  });

  it('rejects too many images and overlong input', () => {
    const images = Array.from(
      { length: MAX_DETAIL_IMAGES + 1 },
      () => `<img data-key="${KEY_A}">`,
    ).join('');
    expect(() => sanitizeDetailHtml(images)).toThrow(/最多/);
    const longText = 'a'.repeat(500_001);
    expect(() => sanitizeDetailHtml(`<p>${longText}</p>`)).toThrow(/过长/);
  });

  it('keeps divider-only content but removes empty anchors', () => {
    expect(sanitizeDetailHtml('<hr>').html).toContain('<hr');
    expect(
      sanitizeDetailHtml('<p><a href="https://example.com"></a></p>').html,
    ).toBe('');
  });
});

describe('extractDetailImageKeys', () => {
  it('returns unique keys in appearance order', () => {
    const html = `<img data-key="${KEY_B}"><p>文字提到 data-key="public/product-details/not-an-img.webp"</p><img alt="x" data-key="${KEY_A}"><img data-key="${KEY_B}">`;
    expect(extractDetailImageKeys(html)).toEqual([KEY_B, KEY_A]);
  });
});

describe('renderDetailHtml', () => {
  it('hydrates each image with the current storage url and escapes attributes', () => {
    const html = `<p>图文</p><img data-key="${KEY_A}" alt="图"><img data-key="${KEY_B}">`;
    const urls: Record<string, string> = {
      [KEY_A]: 'https://cdn.example/public/product-details/a.webp?x=1&y="2"',
      [KEY_B]: 'https://cdn.example/public/product-details/b.jpg',
    };
    const rendered = renderDetailHtml(html, (key) => urls[key] ?? '');
    expect(rendered).toContain(
      `<img src="https://cdn.example/public/product-details/a.webp?x=1&amp;y=&quot;2&quot;" data-key="${KEY_A}" alt="图">`,
    );
    expect(rendered).toContain(
      `src="https://cdn.example/public/product-details/b.jpg" data-key="${KEY_B}"`,
    );
  });

  it('leaves images without a resolvable url untouched and keeps plain html', () => {
    expect(renderDetailHtml('', () => 'x')).toBe('');
    expect(renderDetailHtml('<p>纯文字</p>', () => 'x')).toBe('<p>纯文字</p>');
    expect(renderDetailHtml(`<img data-key="${KEY_A}">`, () => '')).toBe(
      `<img data-key="${KEY_A}">`,
    );
  });

  it('inserts resolved urls literally without expanding dollar replacement patterns', () => {
    const html = `<img data-key="${KEY_A}" alt="图">`;
    const url = `https://cdn.example/img?sig=a$&b$$c$'d$\`e`;
    expect(renderDetailHtml(html, () => url)).toBe(
      `<img src="https://cdn.example/img?sig=a$&amp;b$$c$'d$\`e" data-key="${KEY_A}" alt="图">`,
    );
  });
});
