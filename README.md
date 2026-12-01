# 管网 ROM 工作台

从 Git 克隆后先执行 `git lfs pull`，取齐 ROM 模型和大数据文件。项目需要 Node.js 22 或更新版本。

双击 [Start-ROM.cmd](browser-rom/Start-ROM.cmd)，打开 [管网总览](http://127.0.0.1:8766/demo/)。

1. 总览默认用透明管壁和彩色粒子显示入口流速与流向。点击「计算全部管段」，服务逐段使用当前工况或预填参数求解。灰色云图表示暂无结果。
2. 点开左侧的显示量，可切换「内外同看」并调节「管壁开口」，也可以分别查看压力与应力。底栏可暂停流向动画或开启自动环绕。
3. 左侧选管，直接在右侧修改入口流速或工作基准压力，点「计算此管」。总览和两个单管视图共用这一入口，重算完成后在当前页面刷新结果。窄窗口点「工况与结果」打开右栏。
4. 点顶部「单管外部」查看 Von Mises 云图和沿程截面峰值，或点「单管内部」查看相对压力和沿程取样环。右侧「完整结果与下载」提供放大切面、工况编号及结果清单的入口。

P-01 至 P-07 沿用原布局，各有自己的流体与结构网格和示例模型。每段依次计算压降、映射管壁载荷、求解降阶结构位移并恢复应力。各段独立求解，节点之间尚未进行水力耦合。示例参数和结果用于展示计算流程。

[liantiao 参考案例](http://127.0.0.1:8766/) 可单独复现归档结果。它与七段模型共用求解流程。

## 项目结构

| 目录 | 用途 |
| --- | --- |
| [browser-rom/](browser-rom/README.md) | 主入口、本机服务、单管页面、ROM 计算及 liantiao 网格与模型 |
| [web/](web/README.md) | 三维管网总览。也可单独启动早期合成动画演示 |
| [browser-rom/vtk-client/](browser-rom/vtk-client/README.md) · [java-client/](browser-rom/java-client/README.md) | 从本机服务读取同一 ROM 工况的两个客户端 |
| [csv-demo/](csv-demo/README.md) | 早期合成 CSV 可视化示例 |
| [data/liantiao/](data/liantiao/README.md) | 原档 INP、CSV、工况清单和数据契约 |
| [examples/](examples/README.md) | 两个独立 VTK / C++ 动画示例及构建说明 |
| [docs/](docs/) | 接口、来源与验收记录 |
| build/ | 本机生成的构建产物 |

## 开发与验收

在项目根目录启动与检查：

~~~powershell
node browser-rom/serve.mjs
npm --prefix web run check
node browser-rom/verify-controls.mjs
node browser-rom/verify-api.mjs
node browser-rom/verify-network-models.mjs
node browser-rom/verify-network-api.mjs
node browser-rom/verify-section.mjs
node browser-rom/verify.mjs
~~~

[ROM API](docs/ROM_API.md) 说明工况接口、输出单位和编号。实际测试、已知限制及历史变更见 [交接记录](docs/HANDOFF.md)。
