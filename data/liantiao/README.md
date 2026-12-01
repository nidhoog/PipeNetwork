# liantiao 原始网格与结果

从通过完整性检查的原始两卷归档提取。保留了原目录和 12 份 INP、102 份 CSV 的文件名及字节内容。配套包含结果清单、压力载荷 INC、数据契约、验证报告和 U1–U5 的原始 OpenFOAM `pROM` 字段。共 155 份原档文件，校验值见 [SHA256SUMS](SHA256SUMS)。`gbk-conversion-backup` 是原档中的历史备份，路径一并保留。

## 主要入口

| 内容 | 位置 |
| --- | --- |
| 流体、结构网格和编号 | [MATLAB-Coupling/mesh](MATLAB-Coupling/mesh) |
| 1.5 m/s、10 MPa 归档成功工况 | [results/velocity_1p5 工况清单](MATLAB-Coupling/results/velocity_1p5/data-7656915745399760354/result_manifest.json) |
| 各结果列、编号、坐标和单位 | [数据契约](MATLAB-Coupling/data-contract.md) |
| 原始集成验证 | [集成验证报告](MATLAB-Coupling/integration-validation.md) |
| ITHACA-FV 的 U1–U5 流体输出 | [rom_fields](pipe_U5_pressure_POD_9Powmw/rom_fields) |

工况清单引用同一个工况的流体压力、流体壁面压力、3700 面映射压力、结构位移、应力、应变和 Von Mises CSV。按清单使用对应网格和积分点编号。流体相对压力、工作基准压力和结构 MPa 载荷的区别见数据契约。清单中的本机日志路径是归档记录。

项目根目录运行以下命令可读取仓库内的归档结果，和浏览器运行所用的 ROM 模型逐项比较。克隆后须先拉取 Git LFS 数据。

```powershell
git lfs pull
node browser-rom/verify.mjs
```

可在 Git Bash 中核对已归档的文件字节。

```bash
cd data/liantiao
sha256sum -c SHA256SUMS
```
