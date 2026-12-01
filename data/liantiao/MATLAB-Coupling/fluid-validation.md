# 第二阶段 · 流体 ROM 验证

## 运行方式

在 `liantiao` 下启动 MATLAB，执行：

```matlab
addpath(fullfile(pwd, 'MATLAB-Coupling', 'fluid'));
fluidResult = runFluidROM(3.5);
```

`runFluidROM(velocity)` 在 `MATLAB-Coupling/fluid/output/` 下为每次调用创建独立目录。可选第二参数指定输出根目录。返回 `velocity`（m/s）、绝对路径 `meshPath`、`pressurePath`、`wallPressurePath`、`boundaryPath`，以及内部单元压力极值 `pressureMin`、`pressureMax`（Pa）、`status`（成功为 `ok`）和 `elapsedTime`（秒）。无效输入或读取、导出失败会抛出 MATLAB 错误。

也可直接读取内存中的网格、场和壁面表：

```matlab
mesh = loadOpenFOAMMesh();
data = loadITHACAData();
field = predictPressureField(3.5, mesh, data);
wall = extractWallPressure(mesh, data, field);
```

## 输入与压力约定

- `pipe_U5_pressure_POD_9Powmw/constant/polyMesh/{points,faces,owner,neighbour,boundary}` 提供原始网格。点、面、体单元的 OpenFOAM ID 保留为零基。MATLAB 索引使用 ID+1。
- `matlab_export/pressure_mode_cells.csv` 与 `matlab_export/pressure_coefficients.csv` 提供 11510 个单元的压力基以及 1、3、5 m/s 的系数。先按速度分段线性插值系数，再乘以单模态基。原始快照 `0/p`、`1/p`、`2/p` 属于离线训练数据。本阶段的数值对照采用历史 ROM 场 `rom_fields/U1/pROM` 至 `rom_fields/U5/pROM`。
- 从历史 `rom_fields/U5/pROM` 读取边界条件。wall 与 inlet 为 `zeroGradient`，面值依该边界条件取相邻单元值。outlet 为 `fixedValue 0`。壁面输出是由 ROM 和原边界条件计算的面值。两套面心坐标来自历史 `rom_fields/wall_xyz_pressure_MPa.csv` 和 `rom_fields/wall_xyz_calculix_mm_pressure_MPa.csv`，按面 ID 和 owner 与原网格核对。
- 运动压力是 m²/s²。Pa 和 MPa 按历史壁面表对应的密度 1000 kg/m³ 换算。保留压力符号。

## 前端数据契约

三个 VTK 文件均为 ASCII XML。使用原网格点坐标（m），点序保持不变。用支持标准 VTK XML 的读取器加载，或者解析 XML 中的 `DataArray` 并按空白切分数值。连接数组的 ID 对应 `Points` 中的零基行号。每项 `offsets` 是对应连接段之后的累积位置。可按下表的 `CellData` 字段选取颜色标量。

| 文件 | 拓扑和字段 |
|---|---|
| `fluid-mesh.vtu` | 53868 点、11510 个原始体单元。PointData 为 `openfoam_point_id`，CellData 为 `openfoam_cell_id`。 |
| `fluid-pressure.vtu` | 同样的完整拓扑与 ID。CellData 另含 `pressure_kinematic_m2_s2` 和 `pressure_Pa`，每个原始单元各一个值。 |
| `fluid-boundary.vtp` | 同一套原始点，1152 个真实边界多边形。PointData 为 `openfoam_point_id`。CellData 为 `openfoam_face_id`、`owner_cell_id`、`patch_id`、`boundary_pressure_kinematic_m2_s2`、`boundary_pressure_Pa`。本算例 patch_id 0、1、2 对应 wall（945）、outlet（103）、inlet（104）。 |
| `fluid-wall-pressure.csv` | 945 行。包含 `face_id,owner_cell,x_m,y_m,z_m,X_mm,Y_mm,Z_mm,p_kinematic_m2_s2,p_Pa,p_MPa`。小写坐标为 OpenFOAM 原生米制坐标，大写坐标为历史耦合坐标系的毫米坐标。 |

两份 VTU 将全部真实单元编码为 `VTK_POLYHEDRON`（42）。这种表示保留四面体、六面体和一般多面体的实际面连接。`faces` 中每个单元记录由面数起始，每个面再记录顶点数及顶点 ID。`faceoffsets` 标出各单元记录的结束偏移。内部共享面按 owner 原绕序与 neighbour 反向绕序各存一次。体网格读取器要支持该多面体布局。只支持表面多边形的前端可读取 VTP，所含场为边界压力。三份文件的 PointData 只有点 ID。格式参考 [VTK XML 多面体和 PolyData 文档](https://docs.vtk.org/en/v9.7.0/).

## 实测结果

Windows x64，MATLAB 9.5.0.944444（R2018b）。按 `cell_id` 对比 11510 个内部单元，按 `face_id` 对比 945 个壁面。相对 L2 为 `norm(MATLAB-reference)/norm(reference)`，为无量纲比值。通过阈值为内部最大绝对差 1e-10 m²/s²、壁面最大绝对差 1e-12 MPa。

| 速度 (m/s) | 内部最大绝对差 (m²/s²) | 相对 L2 | 壁面最大绝对差 (MPa) |
|---:|---:|---:|---:|
| 1 | 6.939e-18 | 7.404e-17 | 5.000e-17 |
| 2 | 5.551e-17 | 1.518e-16 | 4.999e-16 |
| 3 | 5.551e-17 | 9.747e-17 | 4.988e-16 |
| 4 | 4.441e-16 | 6.712e-17 | 4.936e-15 |
| 5 | 4.441e-16 | 1.944e-16 | 4.992e-15 |

3.5 m/s 通过 `runFluidROM` 生成全部四个文件。内部场与壁面压力范围均约为 −24.1567208674 至 979.2757209955 Pa。本次验证了插值计算、数据覆盖和导出。3.5 m/s 缺少 FOM 参考场，因此没有验证其物理预测精度。

用独立的 Python 3.12 标准库 XML/CSV 解析逐条回读 3.5 m/s 输出。两个 VTU 的 53868 个点坐标、11510 个单元 ID、全部单元面顶点和绕序与 OpenFOAM 原文件一致。按单元检查有向边闭合，全部通过。两个压力字段长度正确，按 ID 与独立重算值一致。VTP 的 1152 个多边形逐面匹配原连接，outlet 103 个压力值为零，壁面和入口符合原边界条件。CSV 的 945 行面 ID、owner、两套坐标和压力均通过检查。压力和坐标中无 NaN 或 Inf。另实测 0.99、5.01、NaN 和 Inf 被拒绝。验证产物写入系统临时目录。VTK 兼容性验证覆盖 XML 和拓扑，尚未在前端渲染器中加载测试。

