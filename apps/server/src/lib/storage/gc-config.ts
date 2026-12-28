import process from 'node:process';

export const DEFAULT_GC_GRACE_HOURS = 24;
const GRACE_HOURS_FLAG = '--grace-hours';

export type GcGraceHoursParseResult =
  | { error: string; graceHours?: undefined }
  | { error?: undefined; graceHours: number | undefined };

/**
 * 解析 storage:gc 的 --grace-hours 参数。
 * 支持 `--grace-hours=24` 与 `--grace-hours 24`；未指定返回 graceHours=undefined
 * （由调用方回退到环境变量/默认值）。指定但非法（空值、NaN、Infinity、<=0、
 * 缺少值或重复指定）返回 error，调用方必须报错并以非零退出，且不得执行删除。
 */
export function parseGcGraceHoursArgs(args: string[]): GcGraceHoursParseResult {
  let raw: string | undefined;
  let seen = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    let value: string | undefined;
    if (arg === GRACE_HOURS_FLAG) {
      const next = args[index + 1];
      if (next === undefined || next.startsWith('--')) {
        return { error: `${GRACE_HOURS_FLAG} requires a positive number` };
      }
      value = next;
      index += 1;
    } else if (arg.startsWith(`${GRACE_HOURS_FLAG}=`)) {
      value = arg.slice(GRACE_HOURS_FLAG.length + 1);
    } else {
      continue;
    }
    if (seen) {
      return { error: `${GRACE_HOURS_FLAG} can only be specified once` };
    }
    seen = true;
    raw = value;
  }

  if (!seen) {
    return { graceHours: undefined };
  }
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    return {
      error: `${GRACE_HOURS_FLAG} must be a non-empty finite number greater than 0`,
    };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    return {
      error: `${GRACE_HOURS_FLAG} must be a finite number greater than 0 (got: ${trimmed})`,
    };
  }
  return { graceHours: value };
}

export type GcArgsParseResult =
  | { error: string; dryRun?: undefined; graceHours?: undefined }
  | { dryRun: boolean; error?: undefined; graceHours: number | undefined };

/**
 * 解析 storage:gc 的完整命令行参数。仅接受 --dry-run 与 --grace-hours，
 * 任何未知参数（例如拼错的 --dryrun）都必须报错退出，避免误把删除模式当 dry-run。
 */
export function parseGcArgs(args: string[]): GcArgsParseResult {
  let dryRun = false;
  const graceArgs: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (arg === GRACE_HOURS_FLAG) {
      graceArgs.push(arg);
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        graceArgs.push(next);
        index += 1;
      }
      continue;
    }
    if (arg.startsWith(`${GRACE_HOURS_FLAG}=`)) {
      graceArgs.push(arg);
      continue;
    }
    return { error: `unknown argument: ${arg}` };
  }
  const parsed = parseGcGraceHoursArgs(graceArgs);
  if (parsed.error !== undefined) {
    return { error: parsed.error };
  }
  return { dryRun, graceHours: parsed.graceHours };
}

/**
 * 读取 STORAGE_GC_GRACE_HOURS；缺失或非法（非有限数、<=0）时回退到 24 小时。
 */
export function readGcGraceHours(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.STORAGE_GC_GRACE_HOURS?.trim();
  if (!raw) {
    return DEFAULT_GC_GRACE_HOURS;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_GC_GRACE_HOURS;
}
