# 🌳 家庭族谱 (Family Tree)

支持**手机 / 平板 / 电脑**多端访问的中文可视化家庭族谱 Web 应用。支持从 WPS 表单 / Excel / CSV 批量智能导入亲戚资料、自动防交叉排布（含再婚与继父母家庭结构）、导出高清完整族谱 PNG / PDF，以及基于 **IndexedDB 本地离线 + Supabase 云端实时同步** 的双重存储。

## 核心特性

- **清晰无交叉布局**：基于 `@xyflow/react` + `dagre` + 自定义跨层交叉最小化算法，夫妻并排、各自父母自动就近对齐、再婚/不同父母组合分色汇合。
- **手机与桌面双端适配**：针对 iPhone / Android 触控手势、底部抽屉（Bottom Sheet）与安全区深度优化。
- **WPS / Excel 智能导入**：支持下载标准 `.xlsx` 模板，导入前提供绿色（正常）、黄色（重名合并/新建）、红色（手动指定关联人）预览核对。
- **多设备云端实时同步**：内置 Supabase 邮箱登录与行级权限（RLS）隔离，仅本人账号可读写家族隐私数据；未配置云端时自动使用浏览器 IndexedDB 本地持久化。
- **高清全图导出 & JSON 备份**：不受屏幕视口裁剪，一键导出高清 PNG 长图或 PDF，以及 `.json` 完整数据备份恢复。

## 本地运行

```bash
npm install
npm run dev
```

## 开启多设备 Supabase 云同步（免费 3 步）

1. 前往 [supabase.com](https://supabase.com) 创建一个免费项目。
2. 打开 Supabase 控制台左侧 **SQL Editor → New query**，粘贴本仓库 [`supabase/schema.sql`](./supabase/schema.sql) 的全部内容并点击 **Run**。
3. 在 **Project Settings → Data API / API Keys** 复制 `Project URL` 与 `anon / publishable key`（切勿使用 `sb_secret_` / `service_role` 私钥）：
   - **本地开发**：复制 `.env.example` 为 `.env.local` 并填入 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`。
   - **在线部署（GitHub Pages）**：在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 中新建 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`，重新触发一次 Actions 部署后，所有设备打开网址即可直接注册/登录，前端界面不暴露服务器配置。
   - **防免费版 7 天休眠**：仓库已内置 [`.github/workflows/supabase-keepalive.yml`](./.github/workflows/supabase-keepalive.yml)，每 3 天自动轻量保活一次，直接复用上述两个 Actions Variables（未配置时自动跳过不报错）。
