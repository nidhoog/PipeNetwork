# MATLAB 映射模式验证

## 统一入口

`runROMCoupling(velocity, referencePressureMPa, mappingMode)` 支持 `direct` 和 `precice`。省略模式采用 `direct`，省略或传空基准压力采用 10 MPa。返回结构记录 `velocity`、`referencePressureMPa` 和 `mappingMode`，结果清单记录 `velocity_m_per_s`、`referencePressureMPa` 和 `mappingMode`。

两种模式均发布 3700 面映射压力 CSV 和原始 Pa INC，再调用同一个结构入口。工作基准压力仅由现有结构入口叠加一次，公式为 `p_structural_MPa = p_mapped_Pa / 1e6 + referencePressureMPa`。结构预测使用原有 C++ pyMOR 100 阶 DLL 和 3700→1824 压力映射矩阵。两份 INP 和积分点坐标表仍由清单引用固定网格目录。

## 实测

使用 MATLAB R2018b，在同一会话中依次执行 `runROMCoupling(3.5, 10, 'direct')` 和 `runROMCoupling(3.5, 10, 'precice')`。两条完整链路均成功。

| 项目 | direct | precice |
|---|---:|---:|
| 工况目录（相对于 results/velocity_3p5） | data-2201465019640343227 | data-7637715929013669955 |
| 完整流程 elapsedTime（s） | 21.999858 | 13.564651 |
| 流体阶段（s） | 6.583147 | 1.507936 |
| 映射及发布阶段（s） | 3.532686 | 3.091145 |
| 结构阶段（s） | 10.669230 | 8.494654 |
| 最大位移（mm） | 0.010745587376038751 | 0.010745587376038751 |
| 最大 Von Mises（MPa） | 31.597292577705609 | 31.597292577705609 |

计时为单次顺序测试，包含各阶段的实际导出。direct 首次运行从磁盘加载固定网格，随后的 precice 运行命中同一 MATLAB 会话的内存缓存，不能从该组全流程计时推断两种映射方式的相对性能。独立 EXE 本次 CSV 读取、映射与写入合计 50.669 ms，其中最近邻搜索 6.777 ms。

## 数据与退出状态

| 比对项目 | 实测结果 |
|---|---|
| 3700 面映射 Pa 压力 CSV | 按 element_id 与 pressure_face 比对，最大绝对差 0 Pa，容差 1e-9 Pa |
| 原始 Pa INC 与结构 MPa INC | 各自按 3700 个面键回读，Pa INC 等于映射 CSV，MPa INC 符合一次 10 MPa 叠加，转换核查容差 1e-12 MPa |
| 1824 维结构压力 | 用临时只读验证程序调用原 PressureReader、PressureMapper 及同一模型矩阵，对两份结构 INC 计算，逐项完全一致，最大差 0 MPa |
| fluid_mesh.inp 与 solid_mesh.inp | 两种模式引用的文件逐字节一致 |
| fluid_pressure.csv 与 fluid_wall_pressure.csv | 671310 及 945 条，逐字节一致 |
| displacement.csv | 31705 节点，逐字节一致 |
| stress.csv、strain.csv、von_mises.csv | 分别 167865 个积分点，逐字节一致 |
| integration_point_info.csv | 167865 个积分点，逐字节一致 |
| result_manifest.json | 两份均完整，流体、映射兼容状态字段、结构及总状态均为 success |

direct 分支只启动独立 nn_mapping.exe 来做映射，退出码 0。EXE 的 PE 导入只包含 Windows 系统运行库。direct 工况有独立映射日志，无 Participant 日志。precice 分支启动原 fluid_sender.exe 与 solid_receiver.exe，通过 preCICE 动态库运行，两个进程均以 0 退出。两条链路的结构预测仍使用现有 Python 封装和 pyMOR ROM DLL，结构入口检查子进程成功退出后才读取报告。

MATLAB 实测拒绝无效模式参数。另将错误表头的 CSV 传给直接映射入口，确认 EXE 非零退出被 MATLAB 拒绝并报告日志位置。独立映射入口设置了进程超时，原 Participant 超时和退出检查沿用现有实现。
