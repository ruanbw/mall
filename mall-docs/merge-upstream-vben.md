# 合并上游 Vben Admin 流程（mall）

> 适用仓库：`~/projects/mall`（Vben Admin 5 精简定制版）
> 首次编写：2026-12-27

## 0. 现状概览

- 仓库由 `https://github.com/vbenjs/vue-vben-admin.git` 的 `main` 分支**完整克隆**而来，保留了上游全部提交记录、tags 和远程分支引用。
- 初始上游基线：`eb059dbf0380df97d21d1975994949d91417fb70`（`git describe` 为 `v5.7.0-373-geb059dbf0`，2026-12-27 时的 `upstream/main`）。
- 当前只剩一个前端应用：`apps/admin`（原 `apps/web-antd`，包名 `@vben/admin`）。`docs/`、`playground/`、`apps/backend-mock/`、`apps/web-ele/`、`apps/web-naive/`、`apps/web-tdesign/`、`apps/web-antdv-next/`、`.github/`、`.changeset/`、`.vscode/`、`scripts/deploy/` 已删除。
- 被删除的目录和文件都移入了 `~/.Trash/mall-slim-20261227/`（保留了相对路径），需要找回时可以直接从回收站拖回。
- **精简改动在文档生成时尚未提交**，开始合并上游前先按「一、准备」把基线提交、打 tag。

---

## 一、合并前的一次性准备

### 1.1 提交当前精简基线

```bash
cd ~/projects/mall
git add -A
git status                # 核对：删除了精简目录、web-antd 重命名为 admin、以及配置修改
git commit -m "chore: slim vben admin and rename web-antd to admin"
git tag -a vben-base-20261227 -m "vben upstream baseline eb059db + mall slimming"
```

> 今后每次合并完上游，也可以按 `vben-upstream-<上游短哈希>` 打 tag，方便以后回溯「上次同步到哪」。

### 1.2 规划 remote（首次配置自己的仓库时）

目前 `origin` 指向官方仓库。本机 `~/.gitconfig` 里有 `url.git@github.com:.insteadOf=https://github.com/`，所以 clone 出来的 remote 显示成 SSH。

```bash
git remote -v
# 把官方仓库改名为 upstream，留作后续 fetch 用
git remote rename origin upstream
# 添加自己的仓库（没有就先跳过，只保留 upstream 也能合并）
git remote add origin git@github.com:<你的组织>/mall.git
git push -u origin main
git push origin vben-base-20261227    # 或 git push origin --tags
```

注意：**永远不要 push 到 upstream**。

### 1.3 开启 rerere（强烈建议）

让 Git 记住冲突的解决方法，下次遇到同一处冲突自动复用：

```bash
git config rerere.enabled true
git config rerere.autoupdate true
```

### 1.4 本机环境注意（Intel Mac + pnpm 12）

项目 `packageManager` 锁定 `pnpm@11.16.0`，而 `@pnpm/exe@11.16.0` 没有 darwin-x64 二进制，本机全局 pnpm 12 直接跑会报 `ERR_PNPM_PNPM_ENGINE_NO_NATIVE_BINARY`。

- 所有 pnpm 命令前面都加 `pnpm_config_pm_on_fail=ignore`（`npm_config_` 前缀无效，必须是 `pnpm_config_`）。
- turbo 默认以严格模式过滤环境变量，走 turbo 的构建命令要额外加 `--env-mode=loose`，否则子任务里拿不到这个变量：
  ```bash
  pnpm_config_pm_on_fail=ignore pnpm exec turbo build --filter=@vben/admin --env-mode=loose
  ```
  这是本机环境的临时用法，没有写进项目配置（`turbo.json` 不为此做改动）。
- 想省事可把 `export pnpm_config_pm_on_fail=ignore` 写进 `~/.zshrc`（可选）。

---

## 二、本地精简 / 定制清单（冲突高发区）

合并时先对照这张表：**下面这些是我们的有意改动，不要被上游改回去。**

### 2.1 已删除目录（合并后应保持不存在）

| 路径 | 说明 |
| --- | --- |
| `docs/` | 官方文档站（VitePress） |
| `playground/` | 演示代码 |
| `apps/web-ele/`、`apps/web-naive/`、`apps/web-tdesign/`、`apps/web-antdv-next/` | 其它 UI 应用 |
| `apps/backend-mock/` | Nitro Mock 服务 |
| `.github/`、`.changeset/`、`.vscode/`、`scripts/deploy/` | GitHub 配置、changesets、VSCode 配置、Docker 部署脚本 |

### 2.2 已删除的应用内文件 / 目录

- `apps/admin/src/router/routes/modules/demos.ts`
- `apps/admin/src/router/routes/modules/vben.ts`（只把里面的 `Profile` 路由拆到了 `modules/profile.ts`，其余 Vben 外链 iframe、About 路由都删了）
- `apps/admin/src/views/demos/`
- `apps/admin/src/views/_core/about/`
- `apps/admin/src/views/_core/authentication/{code-login,qrcode-login,forget-password,register}.vue`
- `apps/admin/src/locales/langs/{zh-CN,en-US}/demos.json`
- `packages/effects/common-ui/src/ui/about/`（并移除了 `ui/index.ts` 里 `export * from './about'`）

### 2.3 重命名

| 原路径 / 名称 | 现路径 / 名称 |
| --- | --- |
| `apps/web-antd/` | `apps/admin/` |
| 包名 `@vben/web-antd` | `@vben/admin`（`apps/admin/package.json` 的 `name`、`repository.directory`） |
| 根 scripts `dev:antd` / `build:antd` | `dev:admin` / `build:admin` |
| 根 `package.json` 的 `name` | `mall` |

### 2.4 关键定制文件（合并时留意）

| 文件 | 我们的改动 |
| --- | --- |
| 根 `package.json` | scripts 只剩：`dev`（turbo-run dev，自动命中唯一的 admin）、`dev:admin`、`build:admin`、`build`、`build:analyze`、`preview`、`check*` 等；删了 docs/play/ele/naive/tdesign/antdv-next/docker/changeset/version 相关脚本；删了 `@changesets/*` devDependencies |
| `pnpm-workspace.yaml` | 去掉了 `- docs`、`- playground` 两行（其余 catalog、allowBuilds 与上游一致） |
| `vben-admin.code-workspace` | 只保留现有目录（`apps/admin` 及其余仍存在的包） |
| `turbo.json` | 仅去掉 `@vben/backend-mock#build` |
| `apps/admin/.env` | `VITE_APP_TITLE=Mall Admin`、`VITE_APP_NAMESPACE=mall-admin` |
| `apps/admin/.env.development` | 删除了 `VITE_NITRO_MOCK` 变量 |
| `apps/admin/index.html` | 删除了百度统计脚本，更新了 meta description/keywords/author |
| `apps/admin/vite.config.ts` | `/api` 代理 target 从 mock 的 `http://localhost:5320/api` 改为占位的 `http://localhost:8080/api`（**待按真实后端修改**） |
| `apps/admin/src/router/routes/core.ts` | 认证子路由只保留 `Login`（删了 CodeLogin / QrCodeLogin / ForgetPassword / Register） |
| `apps/admin/src/router/routes/modules/profile.ts` | **自建文件**：仅包含 `Profile` 路由（`/profile`） |
| `apps/admin/src/views/_core/authentication/login.vue` | 给 `<AuthenticationLogin>` 传了 `show-code-login` / `show-forget-password` / `show-qrcode-login` / `show-register` / `show-third-party-login` 全为 `false` |
| `apps/admin/src/layouts/basic.vue` | 用户下拉菜单只保留「个人中心」，删掉了 Vben 文档 / GitHub / Issues 外链及对应 import |
| `apps/admin/src/views/dashboard/workspace/index.vue` | 快捷导航改为 首页 / 工作台 / 分析页（去掉了指向 `/demos/*` 的演示链接） |
| `packages/effects/common-ui/src/ui/index.ts` | 不再导出 `about` |
| `internal/tailwind-config/src/theme.css` | 删除了 `@source '../../../docs/'`、`@source '../../../playground/'` 两行 |
| `lefthook.yml` | 仅改了首行注释（去掉了对已删 docs 的引用） |
| `.gitpod.yml` | 启动命令 `dev:play` → `dev:admin` |
| `.gitignore` | 删除了 `**/backend-mock/data` |

> 共享包（`packages/`、`internal/`）里除上面列出的之外尽量不改，改动面越小，以后合并越轻松。

---

## 三、每次同步上游的步骤

### Step 0：确认工作区干净并拉取上游

```bash
cd ~/projects/mall
git switch main
git status                     # 必须干净（无未提交修改）
git fetch upstream --tags --prune
```

### Step 1：看一眼上游新增了什么

```bash
git log --oneline --decorate HEAD..upstream/main | head -50
git diff --stat HEAD...upstream/main | tail -30
# 只看会影响保留代码的改动（排除已删目录）
git diff --stat HEAD...upstream/main -- . ':(exclude)docs' ':(exclude)playground' ':(exclude)apps/web-ele' ':(exclude)apps/web-naive' ':(exclude)apps/web-tdesign' ':(exclude)apps/web-antdv-next' ':(exclude)apps/backend-mock' ':(exclude).github' ':(exclude).changeset'
```

如果上游没有任何新提交，结束。

### Step 2：建同步分支

```bash
git switch -c sync/upstream-$(date +%Y%m%d)
```

### Step 3：合并上游

```bash
git merge upstream/main --no-ff
```

- 没有冲突会直接生成一个 merge commit（先别急着 push，完成 Step 5/6 的清理和验证）。
- 有冲突会停下来，进入 Step 4。

> Git 默认开启重命名检测（`merge.renames=true`），上游对 `apps/web-antd/**` 已有文件的修改通常会自动跟到 `apps/admin/**`。如果某个文件改动太大导致重命名检测失败，会表现为 `apps/web-antd/...` 删除 + 新增，需要按 Step 4 的情况 3 手工处理。

### Step 4：按类型处理冲突

先看全貌：

```bash
git status --short
git diff --name-status --diff-filter=U    # 只看冲突文件
```

#### 情况 1：普通冲突（`UU`）

保留路径（`packages/`、`internal/`、`apps/admin/` 等）按上游新实现为基准合并，再叠加上「二、定制清单」里对应的本地改动。例如：

- `apps/admin/src/layouts/basic.vue`：合入上游的布局修复，但用户下拉菜单保持只有「个人中心」。
- `apps/admin/src/views/_core/authentication/login.vue`：合入上游新字段/校验，但保留 5 个 `show-*` 为 `false` 的 props。
- `apps/admin/src/views/dashboard/workspace/index.vue`：合并上游其它改动，快捷导航保持 首页 / 工作台 / 分析页。
- `apps/admin/src/router/routes/core.ts`：如果上游重构了 core.ts，按新结构只保留 `Login` 和必需的 Root / 404 兜底路由。

解决后：

```bash
git add <file>
```

#### 情况 2：已删除目录/文件被上游修改（`UD` 冲突）或重新出现（合并后变成新增文件）

我们要保持删除。按本机规则**不要用 `rm`**，统一移入回收站，再让 Git 确认删除：

```bash
TRASH=~/.Trash/mall-upstream-$(date +%Y%m%d)
mkdir -p "$TRASH"

# 冲突文件（UD：我们删了、上游改了）——工作区里会出现上游版本
mv docs/src/xxx.md "$TRASH"/ 2>/dev/null
git add -A docs/src/xxx.md      # 标记为已解决（保持删除）

# 合并自动带回来的新增文件（docs/、playground/、apps/backend-mock/ 等目录重新出现）
mv docs "$TRASH"/ 2>/dev/null
mv playground "$TRASH"/ 2>/dev/null
mv apps/backend-mock "$TRASH"/ 2>/dev/null
mv apps/web-ele apps/web-naive apps/web-tdesign apps/web-antdv-next "$TRASH"/ 2>/dev/null
mv .github .changeset .vscode "$TRASH"/ 2>/dev/null
mv scripts/deploy "$TRASH"/ 2>/dev/null
git add -A
```

注意 `mv` 源路径不存在时会报错（`2>/dev/null` 已忽略）；`TRASH` 里若已有同名文件，先挪到带时间戳的子目录或用不同名字。

检查还有没有已删目录里的残留：

```bash
git status --short | grep -E '^(A |\?\?|UU|UD|DU) .*(docs/|playground/|backend-mock/|web-ele/|web-naive/|web-tdesign/|web-antdv-next/|\.github/|\.changeset/|\.vscode/|scripts/deploy/)'
```

#### 情况 3：`apps/web-antd/` 目录又出现了

上游在 `apps/web-antd/` 下新增的文件（或改名幅度过大没被识别成重命名的文件）会以**新增**形式落到 `apps/web-antd/`：

```bash
# 1) 看看上游相对上次同步基线在 apps/web-antd 下改了什么
git diff <上次同步的上游基线sha>..upstream/main -- apps/web-antd

# 2) 把有价值的新增/修改手工对应地合到 apps/admin/ 下（路径、import 同步调整）
#    然后把这个目录整体移入回收站
mv apps/web-antd ~/.Trash/mall-upstream-$(date +%Y%m%d)/
git add -A
```

同时全局确认没有包名/路径回退：

```bash
grep -rn "web-antd" --exclude-dir=node_modules --exclude-dir=.git --exclude=pnpm-lock.yaml --exclude='README*' --exclude-dir=dist .
# 应只剩注释/文档类无害引用；根 package.json、apps/admin/package.json、锁文件里都不该再有 @vben/web-antd
```

#### 情况 4：根配置冲突

| 文件 | 处理原则 |
| --- | --- |
| 根 `package.json` | 保留 `name=mall` 与精简后的 scripts；上游新增的**通用**脚本（lint/check/build 相关）可以按 `@vben/admin` 适配后加回；不要恢复 `build:docs`/`dev:play`/`build:docker`/`changeset`/`version` 等指向已删目录的脚本；上游新增的 devDependencies 保留，但别把 `@changesets/*` 加回来 |
| `pnpm-workspace.yaml` | 保持没有 `docs`、`playground` 两行；**上游新增的 catalog 版本、allowBuilds、overrides 要保留**（这块冲突一般只冲突这两行附近，手工删掉那两行即可） |
| `turbo.json` | 不要恢复 `@vben/backend-mock#build`；上游新增的任务配置保留 |
| `vben-admin.code-workspace` | 以现有目录为准；上游新增的其它 app / docs / playground 条目不要加回来 |

#### 情况 5：应用内被删的路由/页面/组件重新出现

- `demos.ts`、`vben.ts`、`views/demos/`、`views/_core/about/`、多余的认证页、`demos.json`、`common-ui/src/ui/about/`：
  如果上游修改它们产生 `UD` 冲突或重新出现，按情况 2 移入回收站并 `git add -A`。
- `packages/effects/common-ui/src/ui/index.ts` 如果上游改了这个文件并带回了 `export * from './about';`，删掉这一行。
- 上游若在 `views/_core/authentication/login.vue` 里引用了已删页面（很少见），同步清理。
- `apps/admin/src/router/routes/modules/profile.ts` 是我们的自建文件，上游不会改它；但若上游修改了原 `vben.ts` 里的 Profile 路由定义（路径、meta 等），需要同步到 `profile.ts`。

#### 情况 6：`.env` / `index.html` 定制值被改回

合并后检查（见 Step 5）并恢复：`Mall Admin`、`mall-admin`、无 `VITE_NITRO_MOCK`、无百度统计脚本、代理地址为占位/真实后端。

### Step 5：合并后清理核对

```bash
cd ~/projects/mall

# 1) 目录结构
ls apps                         # 应只有 admin
ls -d docs playground .github .changeset .vscode scripts/deploy apps/backend-mock apps/web-antd 2>&1
# 预期全部 "No such file or directory"

# 2) 配置引用
grep -nE 'docs|playground|backend-mock|web-antd' package.json pnpm-workspace.yaml turbo.json vben-admin.code-workspace || true

# 3) 包名 / 脚本
grep -n '"name"' apps/admin/package.json | head -1        # 应为 @vben/admin
grep -n '"dev:admin"\|"build:admin"' package.json

# 4) .env 与 html
grep -nE 'VITE_APP_TITLE|VITE_APP_NAMESPACE|VITE_NITRO_MOCK' apps/admin/.env apps/admin/.env.development
grep -n 'hm.baidu.com' apps/admin/index.html || echo "百度统计已清除"

# 5) 路由/登录/布局定制点还在
test -f apps/admin/src/router/routes/modules/profile.ts && echo "profile.ts ok"
grep -n 'show-code-login' apps/admin/src/views/_core/authentication/login.vue
grep -n "from './about'" packages/effects/common-ui/src/ui/index.ts || echo "about export 已移除"
test ! -f apps/admin/src/router/routes/modules/vben.ts && test ! -f apps/admin/src/router/routes/modules/demos.ts && echo "demo 路由已移除"
```

发现不符合预期的，按「二、定制清单」补回去，补完再重新 `git add -A`。

`apps/admin/CHANGELOG.md` 是上游随包带的变更日志（首行仍是 `# @vben/web-antd`），可以不管它；如果介意，手动改首行即可。

### Step 6：重新安装依赖

```bash
pnpm_config_pm_on_fail=ignore pnpm install
```

- 会更新 `pnpm-lock.yaml`（上游新增/升级依赖，以及本地去掉的依赖），lockfile 要随合并一起提交。
- 如果 `postinstall` 里的 `pnpm -r run --if-present stub` 报 `ERR_PNPM_PNPM_ENGINE_NO_NATIVE_BINARY`，就是环境变量没带（见 1.4）。

### Step 7：验证

```bash
pnpm_config_pm_on_fail=ignore pnpm -F @vben/admin run typecheck
pnpm_config_pm_on_fail=ignore pnpm exec turbo build --filter=@vben/admin --env-mode=loose
pnpm_config_pm_on_fail=ignore pnpm dev     # http://127.0.0.1:5666/
```

手动走查清单：

- [ ] 页面标题是 `Mall Admin`（`<title>`）
- [ ] 登录页 `/auth/login`：没有「注册 / 忘记密码 / 手机登录 / 二维码登录 / 第三方登录」入口
- [ ] `/profile` 可打开（用户下拉 → 个人中心）
- [ ] 用户下拉菜单只有「个人中心」，没有 Vben 文档 / GitHub / Issues
- [ ] `/dashboard/analytics`、`/dashboard/workspace` 正常；工作台快捷导航可点
- [ ] `/demos/...`、`/vben-admin/...` 不再有页面（走 404 fallback）
- [ ] 浏览器 branded 页面不再请求百度统计
- [ ] 有真实后端时：dev 代理 `/api` 指向正确（见 `apps/admin/vite.config.ts`）
- [ ] 可选：`pnpm_config_pm_on_fail=ignore pnpm test:unit`（上游单测）

### Step 8：提交、推送、记录

```bash
git add -A
git status                        # 确认没有意外带回来的已删目录
git commit                        # 保留默认 merge commit 信息即可（或补充说明）
git push -u origin sync/upstream-YYYYMMDD
# 开 PR 合并进 main（自审后可合并）
git switch main && git merge --ff-only sync/upstream-YYYYMMDD && git push origin main
git tag -a vben-upstream-$(git rev-parse --short upstream/main) -m "sync upstream main"
git push origin --tags
```

在下面「同步记录」表里补一行。

---

## 四、同步记录

| 日期 | 上游基线 commit | 备注 |
| --- | --- | --- |
| 2026-12-27 | `eb059db`（`v5.7.0-373-geb059dbf0`） | 初始基线（精简 + web-antd→admin） |

---

## 五、回滚与排错

- **合并冲突处理到一半想重来**（未提交）：`git merge --abort`，工作区回到合并前。
- **已经提交了 merge commit，想撤回**：不要用 `git reset --hard`，用 `git revert -m 1 <merge-commit>` 生成一个反向提交，再推送。
- **误删/需要找回精简的文件**：在 `~/.Trash/mall-slim-20261227/` 里；合并时移走的在 `~/.Trash/mall-upstream-<日期>/` 里，按相对路径挪回即可。
- **`ERR_PNPM_PNPM_ENGINE_NO_NATIVE_BINARY`**：命令前加 `pnpm_config_pm_on_fail=ignore`（见 1.4），走 turbo 的命令再追加 `--env-mode=loose`。
- **rerere 自动解决错了**：删掉 `.git/rr-cache/<哈希>` 对应目录，或 `git rerere forget <path>` 后重新处理冲突。
- **不确定某个上游改动是否必要**：先保留上游实现，把我们的定制点跑一遍验证清单；精简不是目的，项目能跑、能升才是。

---

## 六、已知遗留待办（mall 业务化）

- [ ] `apps/admin/vite.config.ts` 的 `/api` 代理目前是占位 `http://localhost:8080/api`，接真实后端时修改。
- [ ] `apps/admin/.env.production` 的 `VITE_GLOB_API_URL` 仍是上游演示地址 `https://mock-napi.vben.pro/api`，上线前改成真实生产接口。
- [ ] `apps/admin/.env` 的 `VITE_APP_STORE_SECURE_KEY=please-replace-me-with-your-own-key` 上线前替换为自己的随机密钥。
- [ ] `apps/admin/src/views/_core/authentication/login.vue` 里的 `MOCK_USER_OPTIONS`（vben/admin/jack 及默认密码 123456）是原 mock 演示账号，接真实登录接口后清理。
- [ ] `packages/effects/common-ui/src/ui/authentication/` 里的 `code-login.vue`、`qrcode-login.vue`、`forget-password.vue`、`register.vue`、`third-party-login.vue`、`dingding-login.vue` 目前仍留在共享包里（应用已不引用、不会打包），如需要可以后续删除并清理 `index.ts` 导出。
- [ ] 项目根目录的 `README.md` / `README.zh-CN.md` / `README.ja-JP.md` 仍是 Vben 官方说明，后续可替换为 mall 项目自己的 README。
