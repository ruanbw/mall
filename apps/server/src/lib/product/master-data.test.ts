import type { CategoryTreeInput } from './master-data.js';

import { describe, expect, it } from 'vitest';

import {
  buildCategoryTree,
  collectCategorySubtree,
  compareCategorySiblings,
  getPgErrorCode,
  getPgErrorConstraint,
  hasDuplicateAttributeValueText,
  isForeignKeyViolation,
  isUniqueViolation,
  isVariantSpecEligible,
  likeContainsPattern,
  normalizeAttributePresetValues,
  normalizeTemplateBindings,
  parseAttributeNumericInput,
  planAttributePresetValueUpdate,
  planCategoryMove,
  planCategoryPlacement,
  resolveCategoryPathNames,
  validateTemplateBindingAttributes,
} from './master-data.js';
import { INT32_MAX, INT32_MIN, MAX_NUMERIC_VALUE } from './spec.js';
import { MAX_CATEGORY_LEVEL } from './template.js';

function category(
  overrides: Partial<CategoryTreeInput> & { id: string; name: string },
): CategoryTreeInput {
  return {
    ancestorIds: [overrides.id],
    iconKey: '',
    iconUrl: '',
    isLeaf: true,
    level: 1,
    parentId: null,
    slug: '',
    sort: 0,
    status: 1,
    ...overrides,
  };
}

describe('category tree building', () => {
  it('builds nested tree sorted by sort then chinese name', () => {
    const nodes = [
      category({ id: 'rootA', name: '服装', sort: 2, isLeaf: false }),
      category({ id: 'rootB', name: '数码', sort: 1, isLeaf: false }),
      category({
        id: 'phone',
        name: '手机',
        parentId: 'rootB',
        level: 2,
        sort: 0,
        ancestorIds: ['phone', 'rootB'],
        isLeaf: false,
      }),
      category({
        id: 'computer',
        name: '电脑',
        parentId: 'rootB',
        level: 2,
        sort: 0,
        ancestorIds: ['computer', 'rootB'],
        isLeaf: false,
      }),
      category({
        id: 'accessory',
        name: '配件',
        parentId: 'rootB',
        level: 2,
        sort: -1,
        ancestorIds: ['accessory', 'rootB'],
      }),
      category({
        id: 'laptop',
        name: '笔记本',
        parentId: 'computer',
        level: 3,
        ancestorIds: ['laptop', 'computer', 'rootB'],
      }),
      category({
        id: 'orphan',
        name: '孤立类目',
        parentId: 'missing',
        level: 2,
        ancestorIds: ['orphan', 'missing'],
      }),
    ];

    const tree = buildCategoryTree(nodes);
    expect(tree.map((node) => node.id)).toEqual(['orphan', 'rootB', 'rootA']);

    const rootB = tree[1];
    if (!rootB) {
      throw new Error('missing rootB');
    }
    expect(rootB.children.map((node) => node.id)).toEqual([
      'accessory',
      'computer',
      'phone',
    ]);
    const computer = rootB.children[1];
    if (!computer) {
      throw new Error('missing computer');
    }
    expect(computer.children.map((node) => node.id)).toEqual(['laptop']);
    expect(computer.children[0]?.children).toEqual([]);
    // 输入节点不被修改（children 仅存在于输出）
    const firstNode = nodes[0];
    if (!firstNode) {
      throw new Error('missing first node');
    }
    expect('children' in firstNode).toBe(false);
  });

  it('treats self-parented node as root and compares siblings', () => {
    const tree = buildCategoryTree([
      category({
        id: 'self',
        name: '自引用',
        parentId: 'self',
        ancestorIds: ['self'],
      }),
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children).toEqual([]);
    expect(
      compareCategorySiblings({ name: 'A', sort: 1 }, { name: 'B', sort: 0 }),
    ).toBeGreaterThan(0);
    expect(
      compareCategorySiblings({ name: 'A', sort: 1 }, { name: 'A', sort: 1 }),
    ).toBe(0);
  });
});

describe('category path names', () => {
  const names = new Map([
    ['leaf', 'T恤'],
    ['mid', '男装'],
    ['root', '服装'],
  ]);

  it('returns names from root to self', () => {
    expect(
      resolveCategoryPathNames(
        { id: 'leaf', name: 'T恤', ancestorIds: ['leaf', 'mid', 'root'] },
        names,
      ),
    ).toEqual(['服装', '男装', 'T恤']);
  });

  it('falls back to self when ancestor ids empty and blanks missing ancestors', () => {
    expect(
      resolveCategoryPathNames(
        { id: 'leaf', name: 'T恤', ancestorIds: [] },
        names,
      ),
    ).toEqual(['T恤']);
    expect(
      resolveCategoryPathNames(
        { id: 'leaf', name: 'T恤', ancestorIds: ['leaf', 'ghost'] },
        names,
      ),
    ).toEqual(['', 'T恤']);
  });
});

describe('category placement', () => {
  it('creates root and child placements', () => {
    expect(planCategoryPlacement('new', null)).toEqual({
      ok: true,
      parentId: null,
      level: 1,
      ancestorIds: ['new'],
    });
    expect(
      planCategoryPlacement('new', {
        id: 'parent',
        level: 2,
        ancestorIds: ['parent', 'root'],
      }),
    ).toEqual({
      ok: true,
      parentId: 'parent',
      level: 3,
      ancestorIds: ['new', 'parent', 'root'],
    });
  });

  it('rejects parent at max category level', () => {
    expect(MAX_CATEGORY_LEVEL).toBe(4);
    expect(
      planCategoryPlacement('new', {
        id: 'parent',
        level: 4,
        ancestorIds: ['parent', 'l2', 'l3', 'root'],
      }),
    ).toEqual({ ok: false, error: '分类层级最多 4 级' });
    expect(
      planCategoryPlacement(
        'new',
        { id: 'parent', level: 2, ancestorIds: ['parent'] },
        2,
      ),
    ).toEqual({ ok: false, error: '分类层级最多 2 级' });
  });
});

describe('category move planning', () => {
  const r1 = { id: 'r1', parentId: null, level: 1, ancestorIds: ['r1'] };
  const r2 = { id: 'r2', parentId: null, level: 1, ancestorIds: ['r2'] };
  const p = {
    id: 'p',
    parentId: 'r1',
    level: 2,
    ancestorIds: ['p', 'r1'],
  };
  const n = {
    id: 'n',
    parentId: 'p',
    level: 3,
    ancestorIds: ['n', 'p', 'r1'],
  };
  const c = {
    id: 'c',
    parentId: 'n',
    level: 4,
    ancestorIds: ['c', 'n', 'p', 'r1'],
  };
  const categories = [r1, r2, p, n, c];

  it('collects node and all descendants', () => {
    const subtree = collectCategorySubtree(categories, 'p');
    expect(subtree.map((item) => item.id)).toEqual(['p', 'n', 'c']);
  });

  it('no-ops when moving to the current parent', () => {
    const plan = planCategoryMove({ node: n, newParent: p, categories });
    expect(plan.ok).toBe(true);
    if (!plan.ok || plan.changed) {
      throw new Error('expected unchanged plan');
    }
    expect(plan.node).toBe(n);
    expect(plan.descendants).toEqual([]);
    expect(plan.subtreeIds).toEqual(['n', 'c']);
  });

  it('moves a subtree and recalculates levels and ancestor paths', () => {
    const plan = planCategoryMove({ node: n, newParent: r2, categories });
    expect(plan.ok).toBe(true);
    if (!plan.ok || !plan.changed) {
      throw new Error('expected changed plan');
    }
    expect(plan.node).toEqual({
      id: 'n',
      parentId: 'r2',
      level: 2,
      ancestorIds: ['n', 'r2'],
    });
    expect(plan.descendants).toEqual([
      {
        id: 'c',
        parentId: 'n',
        level: 3,
        ancestorIds: ['c', 'n', 'r2'],
      },
    ]);
    expect(plan.subtreeIds).toEqual(['n', 'c']);
  });

  it('moves a subtree to root', () => {
    const plan = planCategoryMove({ node: n, newParent: null, categories });
    expect(plan.ok).toBe(true);
    if (!plan.ok || !plan.changed) {
      throw new Error('expected changed plan');
    }
    expect(plan.node).toEqual({
      id: 'n',
      parentId: null,
      level: 1,
      ancestorIds: ['n'],
    });
    expect(plan.descendants).toEqual([
      {
        id: 'c',
        parentId: 'n',
        level: 2,
        ancestorIds: ['c', 'n'],
      },
    ]);
  });

  it('rejects moving into self or a descendant', () => {
    expect(planCategoryMove({ node: n, newParent: n, categories })).toEqual({
      ok: false,
      error: '不能移动到自身或子分类下',
    });
    expect(planCategoryMove({ node: p, newParent: c, categories })).toEqual({
      ok: false,
      error: '不能移动到自身或子分类下',
    });
  });

  it('handles very large subtrees without overflowing the call stack', () => {
    const count = 140_000;
    const descendants = Array.from({ length: count }, (_, index) => ({
      id: `child-${index}`,
      parentId: n.id,
      level: 4,
      ancestorIds: [`child-${index}`, n.id, p.id, r1.id],
    }));
    const plan = planCategoryMove({
      node: n,
      newParent: null,
      categories: [r1, r2, p, n, ...descendants],
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok || !plan.changed) {
      throw new Error('expected changed plan');
    }
    expect(plan.descendants).toHaveLength(count);
    expect(plan.descendants[0]).toEqual({
      id: 'child-0',
      parentId: n.id,
      level: 2,
      ancestorIds: ['child-0', n.id],
    });
  });

  it('rejects moves that push the subtree beyond max level', () => {
    const m = {
      id: 'm',
      parentId: 'r1',
      level: 2,
      ancestorIds: ['m', 'r1'],
    };
    const m1 = {
      id: 'm1',
      parentId: 'm',
      level: 3,
      ancestorIds: ['m1', 'm', 'r1'],
    };
    const m2 = {
      id: 'm2',
      parentId: 'm1',
      level: 4,
      ancestorIds: ['m2', 'm1', 'm', 'r1'],
    };
    const plan = planCategoryMove({
      node: m,
      newParent: p,
      categories: [r1, r2, p, m, m1, m2],
    });
    expect(plan).toEqual({
      ok: false,
      error: '移动后分类层级将超过 4 级',
    });
  });
});

describe('category template bindings', () => {
  const binding = (
    attributeId: string,
    overrides: Partial<{
      isFilterable: boolean;
      isRequired: boolean;
      isSearchable: boolean;
      isVariantSpec: boolean;
      sort: number;
    }> = {},
  ) => ({
    attributeId,
    isRequired: false,
    isFilterable: true,
    isSearchable: true,
    isVariantSpec: false,
    sort: 0,
    ...overrides,
  });

  it('normalizes valid bindings and rejects duplicates or non-integer sort', () => {
    const input = [binding('attr-a', { isRequired: true, sort: 2 })];
    const normalized = normalizeTemplateBindings(input);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) {
      throw new Error(normalized.error);
    }
    expect(normalized.bindings).toEqual(input);
    expect(normalized.bindings[0]).not.toBe(input[0]);

    expect(
      normalizeTemplateBindings([binding('attr-a'), binding('attr-a')]),
    ).toEqual({ ok: false, error: '属性重复' });
    expect(
      normalizeTemplateBindings([binding('attr-a', { sort: 1.5 })]),
    ).toEqual({ ok: false, error: '排序值必须为整数' });
    expect(
      normalizeTemplateBindings([binding('attr-a', { sort: INT32_MAX + 1 })]),
    ).toEqual({ ok: false, error: '排序值超出范围' });
    expect(
      normalizeTemplateBindings([binding('attr-a', { sort: INT32_MIN - 1 })]),
    ).toEqual({ ok: false, error: '排序值超出范围' });
    expect(
      normalizeTemplateBindings([binding('attr-a', { sort: INT32_MAX })]).ok,
    ).toBe(true);
    expect(
      normalizeTemplateBindings([binding('attr-a', { sort: INT32_MIN })]).ok,
    ).toBe(true);
    expect(
      normalizeTemplateBindings([binding('attr-a'), binding('attr-b')], 1),
    ).toEqual({ ok: false, error: '绑定属性数量不能超过 1 个' });
    expect(normalizeTemplateBindings([])).toEqual({ ok: true, bindings: [] });

    const upperUuid = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    const normalizedUuid = normalizeTemplateBindings([binding(upperUuid)]);
    expect(normalizedUuid).toEqual({
      ok: true,
      bindings: [binding(upperUuid.toLowerCase())],
    });
    expect(
      normalizeTemplateBindings([
        binding(upperUuid),
        binding(upperUuid.toLowerCase()),
      ]),
    ).toEqual({ ok: false, error: '属性重复' });
  });

  it('validates attribute existence and variant spec eligibility', () => {
    const attributes = [
      {
        id: 'enum-preset',
        inputType: 'enum',
        status: 1,
        valueSource: 'preset',
      },
      { id: 'enum-free', inputType: 'enum', status: 1, valueSource: 'free' },
      {
        id: 'multi-preset',
        inputType: 'multi_enum',
        status: 1,
        valueSource: 'preset',
      },
      {
        id: 'text-preset',
        inputType: 'text',
        status: 1,
        valueSource: 'preset',
      },
      {
        id: 'disabled',
        inputType: 'enum',
        status: 0,
        valueSource: 'preset',
      },
    ];
    expect(
      validateTemplateBindingAttributes(
        [
          binding('enum-preset', { isVariantSpec: true }),
          binding('text-preset', { isVariantSpec: false }),
        ],
        attributes,
      ),
    ).toEqual({ ok: true });
    expect(
      validateTemplateBindingAttributes([binding('missing')], attributes),
    ).toEqual({ ok: false, error: '属性不存在' });
    expect(
      validateTemplateBindingAttributes([binding('disabled')], attributes),
    ).toEqual({ ok: false, error: '属性已停用，不能绑定到类目模板' });
    expect(
      validateTemplateBindingAttributes(
        [binding('enum-free', { isVariantSpec: true })],
        attributes,
      ),
    ).toEqual({
      ok: false,
      error: '只有预设枚举属性可以作为 SKU 规格维度',
    });
    expect(
      validateTemplateBindingAttributes(
        [binding('multi-preset', { isVariantSpec: true })],
        attributes,
      ),
    ).toEqual({
      ok: false,
      error: '只有预设枚举属性可以作为 SKU 规格维度',
    });
    expect(
      isVariantSpecEligible({ inputType: 'enum', valueSource: 'preset' }),
    ).toBe(true);
    expect(
      isVariantSpecEligible({ inputType: 'enum', valueSource: 'free' }),
    ).toBe(false);

    const attrUuid = '11111111-1111-4111-8111-11111111111a';
    expect(
      validateTemplateBindingAttributes(
        [binding(attrUuid.toUpperCase(), { isVariantSpec: true })],
        [
          {
            id: attrUuid,
            inputType: 'enum',
            status: 1,
            valueSource: 'preset',
          },
        ],
      ),
    ).toEqual({ ok: true });
  });
});

describe('attribute preset values', () => {
  it('parses and normalizes numeric inputs', () => {
    expect(parseAttributeNumericInput(1.234567)).toBe('1.2346');
    expect(parseAttributeNumericInput(' 2.5 ')).toBe('2.5');
    expect(parseAttributeNumericInput('0')).toBe('0');
    expect(parseAttributeNumericInput(0)).toBe('0');
    expect(parseAttributeNumericInput('-2.34567')).toBe('-2.3457');
    expect(parseAttributeNumericInput('12345678901234.5678')).toBe(
      '12345678901234.5678',
    );
    expect(parseAttributeNumericInput('')).toBeNull();
    expect(parseAttributeNumericInput('   ')).toBeNull();
    expect(parseAttributeNumericInput('abc')).toBeNull();
    expect(parseAttributeNumericInput('Infinity')).toBeNull();
    expect(parseAttributeNumericInput(Number.NaN)).toBeNull();
    expect(parseAttributeNumericInput(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseAttributeNumericInput(1e308)).toBeNull();
    expect(parseAttributeNumericInput('1e308')).toBeNull();
    expect(parseAttributeNumericInput(null)).toBeNull();
    expect(parseAttributeNumericInput(undefined)).toBeNull();
    expect(parseAttributeNumericInput(MAX_NUMERIC_VALUE)).toBe(
      String(MAX_NUMERIC_VALUE),
    );
    expect(parseAttributeNumericInput(-MAX_NUMERIC_VALUE)).toBe(
      String(-MAX_NUMERIC_VALUE),
    );
    expect(parseAttributeNumericInput(MAX_NUMERIC_VALUE + 1)).toBeNull();
    expect(parseAttributeNumericInput(-MAX_NUMERIC_VALUE - 1)).toBeNull();
    expect(parseAttributeNumericInput('100000000000000')).toBeNull();
    expect(parseAttributeNumericInput('-100000000000000')).toBeNull();
  });

  it('normalizes preset values per input type', () => {
    expect(
      normalizeAttributePresetValues('enum', [
        { valueText: '红色', numericValue: 5 },
        { valueText: '蓝色', sort: 2 },
      ]),
    ).toEqual({
      ok: true,
      values: [
        { valueText: '红色', numericValue: null, sort: 0 },
        { valueText: '蓝色', numericValue: null, sort: 2 },
      ],
    });
    expect(
      normalizeAttributePresetValues('number', [
        { valueText: '128G', numericValue: '128' },
        { valueText: '256G', numericValue: 255.55555, sort: 1 },
      ]),
    ).toEqual({
      ok: true,
      values: [
        { valueText: '128G', numericValue: '128', sort: 0 },
        { valueText: '256G', numericValue: '255.5556', sort: 1 },
      ],
    });
    expect(
      normalizeAttributePresetValues('number', [
        { valueText: '128G', numericValue: 'abc' },
      ]),
    ).toEqual({
      ok: false,
      error: '数值属性预设值必须填写数字值',
    });
    expect(
      normalizeAttributePresetValues('number', [{ valueText: '128G' }]),
    ).toEqual({
      ok: false,
      error: '数值属性预设值必须填写数字值',
    });
    expect(
      normalizeAttributePresetValues('bool', [
        { valueText: 'true' },
        { valueText: 'false', sort: 1 },
      ]),
    ).toEqual({
      ok: true,
      values: [
        { valueText: 'true', numericValue: null, sort: 0 },
        { valueText: 'false', numericValue: null, sort: 1 },
      ],
    });
    expect(
      normalizeAttributePresetValues('bool', [{ valueText: '是' }]),
    ).toEqual({ ok: false, error: '布尔属性预设值只能为 true 或 false' });
    expect(
      normalizeAttributePresetValues('text', [
        { valueText: 'A' },
        { valueText: 'A' },
      ]),
    ).toEqual({ ok: false, error: '属性值重复' });
    expect(normalizeAttributePresetValues('text', [])).toEqual({
      ok: true,
      values: [],
    });
    expect(hasDuplicateAttributeValueText([{ valueText: 'A' }])).toBe(false);
    expect(
      hasDuplicateAttributeValueText([{ valueText: 'A' }, { valueText: 'A' }]),
    ).toBe(true);
  });

  it('bounds numeric preset values and sort fields', () => {
    expect(
      normalizeAttributePresetValues('number', [
        { numericValue: MAX_NUMERIC_VALUE + 1, valueText: '超大' },
      ]),
    ).toEqual({
      ok: false,
      error: '数值属性预设值必须填写数字值',
    });
    expect(
      normalizeAttributePresetValues('number', [
        { numericValue: Number.POSITIVE_INFINITY, valueText: '无穷' },
      ]),
    ).toEqual({
      ok: false,
      error: '数值属性预设值必须填写数字值',
    });
    expect(
      normalizeAttributePresetValues('number', [
        { numericValue: MAX_NUMERIC_VALUE, valueText: '上限' },
      ]),
    ).toEqual({
      ok: true,
      values: [
        {
          valueText: '上限',
          numericValue: String(MAX_NUMERIC_VALUE),
          sort: 0,
        },
      ],
    });
    expect(
      normalizeAttributePresetValues('enum', [{ sort: 1.5, valueText: 'A' }]),
    ).toEqual({ ok: false, error: '排序值必须为整数' });
    expect(
      normalizeAttributePresetValues('enum', [
        { sort: INT32_MAX + 1, valueText: 'A' },
      ]),
    ).toEqual({ ok: false, error: '排序值超出范围' });
    expect(
      normalizeAttributePresetValues('enum', [
        { sort: INT32_MIN - 1, valueText: 'A' },
      ]),
    ).toEqual({ ok: false, error: '排序值超出范围' });
    expect(
      normalizeAttributePresetValues('enum', [
        { sort: INT32_MAX, valueText: 'A' },
        { sort: INT32_MIN, valueText: 'B' },
      ]),
    ).toEqual({
      ok: true,
      values: [
        { valueText: 'A', numericValue: null, sort: INT32_MAX },
        { valueText: 'B', numericValue: null, sort: INT32_MIN },
      ],
    });
  });

  it('plans attribute preset value updates with numeric/text consistency', () => {
    expect(
      planAttributePresetValueUpdate(
        'number',
        { numericValue: '1', valueText: '128G' },
        { valueText: '256G' },
      ),
    ).toEqual({
      ok: false,
      error: '数值属性修改属性值文本时必须同时提供数字值',
    });
    expect(
      planAttributePresetValueUpdate(
        'number',
        { numericValue: '1', valueText: '128G' },
        { numericValue: '256', valueText: '256G' },
      ),
    ).toEqual({
      ok: true,
      updates: { valueText: '256G', numericValue: '256' },
    });
    expect(
      planAttributePresetValueUpdate(
        'number',
        { numericValue: '1', valueText: '128G' },
        { numericValue: '1.23456', sort: 2, valueText: '128G' },
      ),
    ).toEqual({
      ok: true,
      updates: { valueText: '128G', numericValue: '1.2346', sort: 2 },
    });
    expect(
      planAttributePresetValueUpdate(
        'number',
        { numericValue: '1', valueText: '128G' },
        { sort: 3, status: 0 },
      ),
    ).toEqual({ ok: true, updates: { sort: 3, status: 0 } });
    expect(
      planAttributePresetValueUpdate(
        'number',
        { numericValue: '1', valueText: '128G' },
        { numericValue: MAX_NUMERIC_VALUE + 1 },
      ),
    ).toEqual({
      ok: false,
      error: '数值属性预设值必须填写数字值',
    });
    expect(
      planAttributePresetValueUpdate(
        'number',
        { numericValue: '1', valueText: '128G' },
        { numericValue: Number.NaN, valueText: '256G' },
      ),
    ).toEqual({
      ok: false,
      error: '数值属性预设值必须填写数字值',
    });
    expect(
      planAttributePresetValueUpdate(
        'enum',
        { numericValue: '5', valueText: '红色' },
        { numericValue: 5, valueText: '蓝色' },
      ),
    ).toEqual({
      ok: true,
      updates: { valueText: '蓝色', numericValue: null },
    });
    expect(
      planAttributePresetValueUpdate(
        'text',
        { numericValue: null, valueText: 'A' },
        { numericValue: '123' },
      ),
    ).toEqual({ ok: true, updates: { numericValue: null } });
    expect(
      planAttributePresetValueUpdate(
        'enum',
        { numericValue: null, valueText: 'A' },
        { sort: INT32_MAX + 1 },
      ),
    ).toEqual({ ok: false, error: '排序值超出范围' });
    expect(
      planAttributePresetValueUpdate(
        'enum',
        { numericValue: null, valueText: 'A' },
        { sort: 1.5 },
      ),
    ).toEqual({ ok: false, error: '排序值必须为整数' });
    expect(
      planAttributePresetValueUpdate(
        'bool',
        { numericValue: null, valueText: 'true' },
        { valueText: 'false' },
      ),
    ).toEqual({
      ok: true,
      updates: { valueText: 'false', numericValue: null },
    });
    expect(
      planAttributePresetValueUpdate(
        'bool',
        { numericValue: null, valueText: 'true' },
        { valueText: '是' },
      ),
    ).toEqual({ ok: false, error: '布尔属性预设值只能为 true 或 false' });
    expect(
      planAttributePresetValueUpdate(
        'bool',
        { numericValue: null, valueText: '是' },
        { sort: 2 },
      ),
    ).toEqual({ ok: false, error: '布尔属性预设值只能为 true 或 false' });
  });
});

describe('shared master data utilities', () => {
  it('escapes LIKE patterns', () => {
    expect(likeContainsPattern('手机')).toBe('%手机%');
    expect(likeContainsPattern('50%_\\')).toBe(String.raw`%50\%\_\\%`);
  });

  it('reads postgres error codes', () => {
    expect(getPgErrorCode({ code: '23505' })).toBe('23505');
    expect(getPgErrorCode({ code: 23_505 })).toBeNull();
    expect(getPgErrorCode(new Error('boom'))).toBeNull();
    expect(getPgErrorCode(null)).toBeNull();
    expect(getPgErrorCode('23505')).toBeNull();
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ code: '23503' })).toBe(false);
    expect(isForeignKeyViolation({ code: '23503' })).toBe(true);
    expect(isForeignKeyViolation({ code: '23505' })).toBe(false);
  });

  it('reads constraint names through wrapped cause chains', () => {
    const cause = { code: '23505', constraint: 'product_slug_unique' };
    const wrapped = new Error('query failed', { cause });
    expect(getPgErrorConstraint(cause)).toBe('product_slug_unique');
    expect(getPgErrorConstraint(wrapped)).toBe('product_slug_unique');
    expect(getPgErrorCode(wrapped)).toBe('23505');
    expect(isUniqueViolation(wrapped)).toBe(true);
    expect(getPgErrorConstraint({ code: '23505' })).toBeNull();
  });

  it('walks nested cause chains and stops on cycles', () => {
    const pgUnique = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'product_sku_sku_code_unique',
    });
    const wrapped = new Error('Failed query', { cause: pgUnique });
    const doubleWrapped = { cause: wrapped, message: 'outer' };
    expect(getPgErrorCode(pgUnique)).toBe('23505');
    expect(getPgErrorCode(wrapped)).toBe('23505');
    expect(getPgErrorCode(doubleWrapped)).toBe('23505');
    expect(isUniqueViolation(doubleWrapped)).toBe(true);

    const pgForeignKey = Object.assign(new Error('fk violation'), {
      code: '23503',
    });
    const wrappedFk = new Error('Failed query', { cause: pgForeignKey });
    expect(getPgErrorCode(wrappedFk)).toBe('23503');
    expect(isForeignKeyViolation(wrappedFk)).toBe(true);
    expect(isUniqueViolation(wrappedFk)).toBe(false);

    const nonPgCodeThenCause = {
      cause: { code: '23505' },
      code: 'ERR_SOMETHING',
    };
    expect(getPgErrorCode(nonPgCodeThenCause)).toBe('ERR_SOMETHING');
    expect(getPgErrorCode({ cause: { code: '23505' }, code: 123 })).toBe(
      '23505',
    );

    const cyclicError = new Error('cycle') as Error & { cause?: unknown };
    cyclicError.cause = cyclicError;
    expect(getPgErrorCode(cyclicError)).toBeNull();
    expect(isUniqueViolation(cyclicError)).toBe(false);
    const cycleA: { cause?: unknown } = {};
    const cycleB: { cause?: unknown } = { cause: cycleA };
    cycleA.cause = cycleB;
    expect(getPgErrorCode(cycleA)).toBeNull();
    expect(getPgErrorCode(cycleB)).toBeNull();
  });
});
