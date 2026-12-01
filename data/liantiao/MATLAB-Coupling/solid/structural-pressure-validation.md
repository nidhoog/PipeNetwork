# 结构工作压力转换与 100 阶预测验证

ITHACA-FV 输出以选定参考压力为零点的相对压力，单位 Pa。preCICE 的压力传输、945→3700 最近邻映射、映射 CSV 及历史比较用 Pa INC 沿用既有定义。正式结构 INC 对每个面应用 `p_structural_MPa = p_ITHACA_Pa / 1e6 + referencePressureMPa`。默认的 10.0 MPa 是物理工作压力基准。

## MATLAB 调用

```matlab
addpath(fullfile(pwd, 'MATLAB-Coupling', 'fluid'));
addpath(fullfile(pwd, 'MATLAB-Coupling', 'precice'));
addpath(fullfile(pwd, 'MATLAB-Coupling', 'solid'));
fluidResult = runFluidROM(3.5);
mappedResult = runPreciceTransfer(fluidResult);
assert(strcmp(mappedResult.status, 'success'), mappedResult.errorMessage);
solidResult = runStructuralROM(fluidResult.resultDirectory); % 默认 10.0 MPa
% 其他基准可在新的工况运行目录传入 runStructuralROM(resultDirectory, referencePressureMPa)
```

本次实测复用现有 3.5 m/s 统一目录和其已验证的映射 CSV。先在 MATLAB R2018b 独立生成 MPa INC 并用 Python 按面键检查，再运行 MATLAB 的 `runStructuralROM`。MATLAB 经项目已有 Python 解释器的 ctypes 调用预编译 `C++/bin/pymor_rom.dll`，实际校验 ABI 为 1，降阶系数长度为 100。DLL 加载和预测均成功。

`PressureReader.cpp` 读取 `*DLOAD`、面键和有限浮点值。单位由 C API 参数决定；`PressureMapper.cpp` 仅在 Pa 模式除以 1e6，且仅在诊断开关打开时额外加 10。实际调用 `pymor_predict_file(handle, inc, PYMOR_MPA, 0)`，基准只在 MATLAB 生成 INC 时加入一次。既有 3700→1824 压力映射算子沿用原模型。

## 3.5 m/s 实测

| 核验项 | 结果 |
| --- | --- |
| 原始相对压力范围 | −24.1567208673749 至 979.275720995498 Pa |
| 物理工作压力基准 | 10.0 MPa |
| 结构载荷范围 | 9.999975843279133 至 10.000979275720995 MPa |
| 完整性 | 3700 个唯一面键全部对应，无缺失或额外面 |
| 逐面转换最大绝对误差 | 0 MPa（按双精度公式回读） |
| 原始数据验证 | 原映射 CSV 与第 3 步文件逐字节一致；原 Pa INC 按面键与第 3 步一致 |
| 位移 | 31,705 节点，分量范围 −0.010646256751038188 至 0.010622201385947817 mm |
| 应力 | 167,865 积分点，分量范围 −38.256773563922991 至 28.982491452210724 MPa |
| 应变 | 167,865 积分点，分量范围 −0.00024611127069912639 至 0.00022695711721457717，无量纲 |
| Von Mises | 167,865 积分点，范围 0.24307991386807032 至 31.597292577705609 MPa |
| 计时 | DLL 文件读取、压力映射和预测 0.0751 秒；MATLAB 结构调用含转换、加载与 CSV 发布 10.341 秒 |

位移键及顺序与结构 INP 一致，三类积分点场与固定积分点清单逐项一致，全部结果有限。两份 INP 与固定资产的 SHA-256 一致，全部 100 阶模型二进制与交付清单的 SHA-256 一致。

[统一结果清单](../results/velocity_3p5/data-2578404168658846355/result_manifest.json) · [压力转换记录](../results/velocity_3p5/data-2578404168658846355/solid/pressure_conversion.json) · [结构预测报告](../results/velocity_3p5/data-2578404168658846355/solid/structural_report.json) · [转换日志](pressure-conversion-matlab.log) · [预测日志](structural-prediction-matlab.log)
