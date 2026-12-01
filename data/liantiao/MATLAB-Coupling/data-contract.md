# MATLAB-Coupling 数据契约 v1

每次运行在 `results/velocity_<速度>/data-<唯一编号>/` 下发布一份数据。速度 3.5 m/s 的父目录为 `velocity_3p5`。消费者从 `result_manifest.json` 读取文件路径和阶段状态。路径相对于清单目录。仅在对应阶段为 `success` 时消费工况结果。结构求解前 `solid_status` 为 `not_run`，结构网格和积分点坐标仍可读取。预测完成后状态为 `success`。

```text
data-<唯一编号>/
  fluid/
    fluid_mesh.inp
    fluid_element_map.csv
    fluid_wall_faces.csv
    fluid_pressure.csv
    fluid_wall_pressure.csv
  precice/
    mapped_pressure_3700.csv
    wall_velocity.inc
  solid/
    solid_mesh.inp
    integration_point_info.csv
    structural_pressure_MPa.inc
    pressure_conversion.json
    structural_report.json
    displacement.csv           # 结构预测成功后发布
    stress.csv                 # 同上
    strain.csv                 # 同上
    von_mises.csv              # 同上
  result_manifest.json
```

## 流体网格与压力

`fluid_mesh.inp` 使用 C3D4 四面体，坐标为原始 OpenFOAM 坐标系、单位 m。所有原始点保留坐标，OpenFOAM 零基点 ID 对应 INP 节点 ID 减 1。原始点后依次添加各原始单元中心与各原始面的中心节点。每个面用共享面心分成三角形，再分别连接所有者和邻居的单元中心；相邻单元共用一致的三角面。原始体单元 ID 保留在映射表中。采用的 C3D4 类型定义见 [Abaqus 三维实体单元库](https://docs.software.vt.edu/abaqusv2026/English/SIMACAEELMRefMap/simaelm-r-3delem.htm)。

| 文件 | 字段 | 键与含义 |
| --- | --- | --- |
| `fluid_element_map.csv` | `exported_element_id,original_cell_id` | 正整数 INP 单元号为唯一键，零基 OpenFOAM 单元号可重复 |
| `fluid_pressure.csv` | `cell_id,pressure` | `cell_id` 是正整数 INP 单元号。压力为 float64、Pa；每个子四面体取原始单元压力 |
| `fluid_wall_faces.csv` | `face_id,node_ids` | 零基 OpenFOAM 面号，配合一个以空格分隔的正整数 INP 节点号字符串，保持原始多边形绕序 |
| `fluid_wall_pressure.csv` | `face_id,x,y,z,pressure` | 零基 OpenFOAM 壁面 ID；面心为 float64、m；压力为 float64、Pa |

按 INP 单元 ID 关联体压力并为单元着色。壁面着色按 `face_id` 关联多边形拓扑和壁面压力。面心列可用来展示采样点。

## preCICE 结果

`mapped_pressure_3700.csv` 包含 `element_id,pressure_face,x_m,y_m,z_m,p_Pa`。键由正整数结构接收单元号和字符串局部面号 `P1`–`P4` 组成。坐标为 float64、m，位于 preCICE 接收网格坐标系。压力为 float64、Pa。对应 INC 含 `*DLOAD` 和同一组面键、Pa 压力。保留输入压力符号，偏置为 0 Pa。

这 3700 个面键属于 preCICE 接收网格；与 100 阶模型的结构网格之间的载荷传递使用现有结构压力映射。前端仅在有独立的面 ID 对应表时才把这组面键直接关联到 100 阶结构网格。流体原生坐标、preCICE 接收坐标和结构模型坐标分别保留其原坐标系，叠图需要已有的坐标变换。

## 结构网格与结果

`solid_mesh.inp` 使用原始 C3D4 和 C3D6，坐标为 mm。节点和单元标签、局部节点顺序均沿用原始模型。现有 6,927 个 C3D6 单元均为原始折叠楔形，含重复节点 ID；显示端应保留局部连接顺序并对零面积边界面做退化处理。几何 INP 用于结果关联和显示。

| 文件 | 字段 | 键、单位及含义 |
| --- | --- | --- |
| `node-info.csv`（现有 C++ 几何输出） | `node_id,X_mm,Y_mm,Z_mm` | 真实节点 ID，参考坐标 mm。交付的 INP 已提供同一节点几何 |
| `integration_point_info.csv`（现有 C++ 名为 `integration-point-info.csv`） | `element_id,integration_point_id,X_mm,Y_mm,Z_mm` | 真实单元号、单元内正整数积分点号；参考位置 mm |
| `displacement.csv` | `node_id,U1_mm,U2_mm,U3_mm` | 节点位移分量，mm |
| `stress.csv` | `element_id,integration_point_id,S11_MPa,S22_MPa,S33_MPa,S12_MPa,S13_MPa,S23_MPa` | 积分点应力张量分量，MPa |
| `strain.csv` | `element_id,integration_point_id,E11,E22,E33,E12,E13,E23` | 积分点应变，无量纲；剪切列是张量剪切分量 |
| `von_mises.csv`（现有 C++ 名为 `von-mises.csv`） | `element_id,integration_point_id,von_mises_MPa` | 积分点等效应力，MPa |

所有结构 ID 为正整数，其余数值列为有限 float64。积分点号每个单元重新计数，C3D4 有积分点 1，C3D6 有积分点 1 和 2。应力、应变和 Von Mises 以复合键关联积分点坐标。可按点显示，或按单元做明确标注的积分点归约后着色。结构变形按节点 ID 关联位移，在 mm 制参考坐标上加位移。积分点结果保留积分点归属。

## 固定数据和工况数据

`mesh/` 保存固定资产，包括两份 INP、流体子单元映射、壁面拓扑和真实结构积分点位置。运行目录携带相同的固定资产副本。压力、耦合 INC、位移、应力、应变和 Von Mises 随工况变化。结构预测完成前只发布几何和积分点位置。


## 正式结构载荷

`precice/wall_velocity.inc` 和 `precice/mapped_pressure_3700.csv` 保存原始相对压力（Pa）。`solid/structural_pressure_MPa.inc` 用于结构预测，每个面的值为 `p_Pa / 1e6 + referencePressureMPa`，`referencePressureMPa` 默认 10.0，表示实际工作压力基准。INC 第一行仍为 `*DLOAD`，单位通过文件名、清单 `structural_input_unit` 和 `pressure_conversion.json` 标记。结构 DLL 按 MPa、诊断偏移关闭读取。`structural_report.json` 记录转换、ABI、降阶阶数、预测时间与输出范围。

## 统一入口与前端读取顺序

在 MATLAB 中将 `MATLAB-Coupling` 加入路径，调用 `result = runROMCoupling(3.5)`。每次新建 `results/velocity_<速度>/data-<唯一编号>/`，固定网格随工况附同内容副本，可按文件内容缓存。结果结构返回本机绝对路径。清单中的数据资产路径相对清单目录，`logs` 内记录本机日志绝对路径。`status` 汇总全链，`fluid_status`、`precice_status`、`solid_status` 标记阶段。失败时 `failed_stage` 和 `error_message` 提供原因，已完成阶段资产仍可按分阶段状态读取，缺失文件在 MATLAB 返回结构中以空字符串表示。

1. 解析流体 INP 的节点和单元表，用 `fluid_pressure.csv:cell_id` 匹配 INP 单元标签并以 Pa 着色。壁面用 `face_id` 连接壁面拓扑和压力。若需按 CFD 母单元筛选，用 `fluid_element_map.csv` 回查 OpenFOAM 单元 ID。
2. 按结构 `node_id` 读取位移并叠加至原始 INP 节点坐标，两者单位为 mm。MATLAB 返回的 `maxDisplacement` 是节点位移向量模的全局峰值，单位 mm。
3. 结构应力、应变和 Von Mises 均按 `(element_id,integration_point_id)` 与 `integration_point_info.csv` 连接。显示积分点值时使用其参考坐标。按结构单元着色时，应显式选定并标注归约规则；位移仍按真实节点 ID 连接。应力和 Von Mises 单位为 MPa，应变无量纲。
4. 压力回溯使用 Pa 映射 CSV 和 Pa INC，正式加载读取标记为 MPa 的 `solid/structural_pressure_MPa.inc`。清单和转换记录提供工作压力基准。
