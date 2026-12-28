export type DeviceSeedMode = 'export' | 'help' | 'import' | 'validate';

export const DEVICE_CATALOG_USAGE = [
  '用法：seed-device-catalog [--dry-run | --export-only | --help]',
  '  --dry-run      仅本地校验数据集，不写文件、不访问 API',
  '  --export-only  校验并导出 JSON / CSV / README，不访问 API',
  '  --help, -h     显示本帮助',
  '  无参数         校验、导出后通过后台 API 幂等导入',
].join('\n');

const MODE_FLAGS = new Set(['--dry-run', '--export-only']);

/** 解析 device-catalog 种子脚本的命令行模式 */
export function parseDeviceSeedMode(args: readonly string[]): DeviceSeedMode {
  const flags = args.filter((arg) => arg !== '--');
  if (flags.includes('--help') || flags.includes('-h')) {
    return 'help';
  }
  const unknown = flags.filter((arg) => !MODE_FLAGS.has(arg));
  if (unknown.length > 0) {
    throw new Error(
      `未知参数：${unknown.join(' ')}（支持 --export-only、--dry-run、--help）`,
    );
  }
  const hasExport = flags.includes('--export-only');
  const hasDryRun = flags.includes('--dry-run');
  if (hasExport && hasDryRun) {
    throw new Error('--export-only 与 --dry-run 只能指定一个');
  }
  if (hasExport) {
    return 'export';
  }
  if (hasDryRun) {
    return 'validate';
  }
  return 'import';
}
