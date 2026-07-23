# 楚汉弈境 · Parti 3D 中国象棋

Low-poly 风格的 Parti 双人联机 / 单人 AI 中国象棋房间。规则由房主 Worker 权威执行，
Three.js 客户端只负责交互与表现。

```bash
npm install
npm run dev
npm test
npm run build
npm run package
```

`npm run build` 生成完整的 `dist/` Parti filesystem 房间包；`npm run package` 额外生成
可在 Parti 中“从 ZIP 导入”的 `parti.room.zip`。

## 发布到房间市场

推送 `v*` tag（例如 `v1.0.0`）后，GitHub Actions 会：

1. 构建并校验 `dist/`
2. 创建/更新对应 Release（上传 `parti.room.zip` + `parti.room.json`）
3. 将 `dist/` 强制同步到 `parti-package` 分支（一键安装源）
4. 在 [Parti 房间市场](https://github.com/glink25/Parti/issues) 创建或刷新登记 Issue

市场 Issue 标题：`[parti-room] glink24/parti-xiangqi@parti-package`

### 启用自动刷市场 Issue（可选）

1. 在 GitHub 创建 Classic PAT，勾选 `public_repo`
2. 在本仓库 Settings → Secrets and variables → Actions 添加：
   - Name: `MARKET_REGISTRY_TOKEN`
   - Value: 上一步的 Token

不配置 Token 时，CI 仍会发布 `parti-package` 与 Release，但需手动编辑 Issue 触发 re-triage。

也可在 Actions 页对已有 `v*` tag 使用 `workflow_dispatch` 重新打包发布。

## 人工验收

把 `dist/` 或 `parti.room.zip` 导入 Parti，分别验证单人 AI、双人随机选边、断线重连、
移动端触控，以及炮杀、车冲撞、将杀镜头。自动测试只覆盖确定性的规则与 AI 合法性。
