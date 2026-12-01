# MATLAB 统一耦合入口验证

在 Windows MATLAB R2018b（9.5.0.944444）从项目根目录实际执行：

```matlab
addpath(fullfile(pwd, 'MATLAB-Coupling'));
result = runROMCoupling(3.5);
```

MATLAB 退出码为 0。统一入口按顺序调用已有的 `runFluidROM`、`runPreciceTransfer` 和 `runStructuralROM`。流体入口接受统一运行目录，结构入口接受含运行目录的 preCICE 结果结构，也保留直接传目录的用法。各阶段计算继续使用已有模型和映射。

| 验收项 | 3.5 m/s 实测 |
|---|---|
| 返回状态 | `success`；清单中流体、preCICE、结构均为 `success` |
| 流体压力 | 671,310 个 INP 子单元压力及 945 条壁面压力，ID 完整 |
| preCICE | 3.5.0，真实 945→3700，完成 1 个窗口，退出码 0/0 |
| INC | Pa 和正式 MPa 两份，各 3700 个唯一且一致的面键 |
| 压力基准 | 10.0 MPa；逐面回读验证 `p_MPa = p_Pa / 1e6 + 10.0` 的最大绝对误差 0 MPa；DLL 以 `PYMOR_MPA`、诊断开关 0 读取 |
| 结构模型 | 现有 C++ DLL，ABI 1，100 阶，预测成功 |
| 结构输出 | 位移 31,705 个节点；应力、应变及 Von Mises 各 167,865 项，积分点复合键与几何清单逐项一致；所有值有限 |
| 峰值 | 最大位移向量模 0.010745587376038751 mm；最大 Von Mises 31.597292577705609 MPa |
| 运行耗时 | 23.461 秒；流体 9.706 秒，preCICE 原生映射及等待 0.281 秒，结构 DLL 文件输入、映射及预测 0.059 秒 |
| 返回路径 | 清单和全部 12 个交付文件路径均为实际存在的绝对路径 |

对运行目录的 12 个交付文件逐个做 SHA-256 对比，均与此前独立阶段的 3.5 m/s 文件一致。流体和固体 INP 同时与固定网格资产一致。独立解析确认压力单元键等于流体 INP 单元键集合；结构节点按位移表逐行核对，所有积分点所属单元均存在于固体 INP。

## 失败控制

- 实际调用 `runROMCoupling(0)` 时，速度校验失败，清单保留 `fluid=failed, precice=not_run, solid=not_run`，记录错误和日志。[流体失败清单](results/velocity_0/data-743122156717288458/result_manifest.json)
- 在独立的 MATLAB 测试工作目录用临时函数注入结构阶段错误。流体和 preCICE 实际完成并保留 CSV、INC 和通信日志。返回 `failedStage=solid`，清单保留流体和 preCICE 的成功状态，结构结果路径为空。[结构失败清单](results/velocity_3p5/data-849833709081651048/result_manifest.json) · [故障测试 MATLAB 日志](integration-failure-matlab.log)

[成功结果清单](results/velocity_3p5/data-1289655857383650622/result_manifest.json) · [MATLAB 实测日志](integration-matlab.log) · [阶段日志](results/velocity_3p5/data-1289655857383650622/integration.log) · [数据契约](data-contract.md)
