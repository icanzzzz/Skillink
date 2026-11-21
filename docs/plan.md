# 路线图意向

> 这里记录的是**尚未实现的功能意向**，不是承诺排期，也不代表已进入设计或开发。每项给出目标、可复用基础、缺口、粗略工作量和风险；工作量是相对量级（S / M / L），不是时间承诺。评估依据：2026-11-21 仓库审计第 6 节。

## 1. 修改目标应用路由的易用性，可选目标目录单独应用路由

- **目标**：修改目标应用路由的易用性，可选目标目录单独应用路由。
- **可复用基础**：`packages/core/src/apply.ts:32-37` 的 `ApplyInput` 已支持 `targetId`，`apps/cli/src/commands/lifecycle.ts:98` 已有 `apply --target <id>`。
- **缺口**：GUI 没有对单个 target 执行应用的入口；变更后仍需整包 `apply`，也没有按 target 展示应用结果。
- **粗略工作量**：S
- **风险**：低。只写 target 投影，不修改项目源码。

## 2. skill+package 打包导出功能

- **目标**：skill+package 打包导出功能。
- **可复用基础**：`packages/core/src/target-graph.ts` / `packages/core/src/package-graph.ts` 的依赖解析、`packages/core/src/skill-integrity.ts` 的内容哈希、`packages/core/src/skill-md.ts` 的 frontmatter 解析。
- **缺口**：目前没有任何归档能力（无 zip/tar 依赖）；导出格式、导出范围以及导出后的消费/再导入方式都未定义。
- **粗略工作量**：M-L
- **风险**：中。需要新增依赖，并且要先定义“导出后如何导入”的闭环。

## 3. 名称补全功能

- **目标**：名称补全功能。
- **可复用基础**：`packages/core/src/skill-scan.ts:109` 的 `scanSkillPackages` 返回候选项名称，GUI 安装卡片已预填名称，`skill list --json` 可作为候选来源。
- **缺口**：commander 没有补全生成；`--name` 等文本输入没有候选提示，也没有统一的候选来源。
- **粗略工作量**：S-M
- **风险**：低。

## 4. 修改操作逻辑，更加易用

- **目标**：修改操作逻辑，更加易用。
- **可复用基础**：`apps/cli/src/command-runtime.ts` / `apps/cli/src/mutation.ts` 已把路径解析、加锁和自动提交集中化。
- **缺口**：需求本身还没有定义；需要先写 spec，明确要改哪些操作以及验收标准。
- **粗略工作量**：未评估（需求未定义，暂无法给出 S/M/L）
- **风险**：高。范围容易发散，且可能与“不自动修改项目源码”等既有非目标冲突。
