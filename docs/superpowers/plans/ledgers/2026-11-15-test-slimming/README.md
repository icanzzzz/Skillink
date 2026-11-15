# 测试精简删除台账（2026-11-15）

对应计划：[../../2026-11-15-test-suite-slimming.md](../../2026-11-15-test-suite-slimming.md)
对应报告：[../../2026-11-15-test-slimming-report.md](../../2026-11-15-test-slimming-report.md)

每个 `M*-ledger.md` 由该模块的执行子代理产出，记录：

- 基线快照（静态用例 / 展开后运行时 / 行数）；
- **删除台账**：每条删除的用例 → 仍保留的覆盖者（`file: "case"`）与理由；指不到覆盖者的一律 keep；
- **合并台账**：哪些用例被并进哪个 `it.each` / 流程用例，每行是否保留独立 fixture 与独立期望；
- **恢复台账**：独立审计判定覆盖不足后补回的用例及原删除理由为何不成立；
- 最终用例清单与验证证据。

不是每条删除都等价：`strict-subset` 表示被删者是保留者的严格子集；`covered-by-layer` 表示同一行为在更低层已有覆盖；`fixture-permutation` 表示差异仅为 fixture；`impl-detail` 表示断言的是实现细节而非公开契约。

审计结论：首轮 FAIL（2 blocking），补回后复审 PASS。详见报告「独立审计」。
