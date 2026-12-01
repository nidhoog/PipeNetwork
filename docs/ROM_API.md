# 流固耦合工况接口 v1

总览、单管、VTK 和 Java 可用同一个工况 ID 读取七段管网示例结果。每段具有独立的网格、映射和降阶模型。liantiao 是保留的归档参考模型，两类模型共用 `operatingPoint` 求解入口。

## 调用约定

从 browser-rom 运行 Start-ROM.cmd，在本机访问 http://127.0.0.1:8766。HTTP 接口只监听本机。

| 方法和路径 | 用途 | 成功状态 |
| --- | --- | --- |
| GET /api/v1/model | 获取 liantiao 参考模型版本与固定几何清单 | 200 |
| GET /api/v1/network/cases | 获取管段、预填入参及最近一次成功工况 | 200 |
| GET /api/v1/geometry/{name} | 按清单下载指定模型的固定 INP 或积分点坐标表 | 200 / 304 |
| POST /api/v1/runs | 提交工况，可用 `pipe_id` 选择管段 | 202 |
| GET /api/v1/runs/{id} | 查询状态及结果清单地址 | 200 |
| GET /api/v1/runs/{id}/manifest | 获取成功工况的参数、单位、文件及峰值 | 200 |
| GET /api/v1/runs/{id}/files/{name} | 下载工况 CSV | 200 |
| GET /api/v1/runs/{id}/view | 获取管段总览表面位置和逐顶点结果 | 200 |
| GET /api/v1/runs/{id}/fields | 获取单管浏览用的逐节点、单元及积分点结果 | 200 |

提交时使用 Content-Type: application/json。

~~~json
{"pipe_id":"P-04","velocity_m_s":2.5,"reference_pressure_mpa":10.5}
~~~

velocity_m_s 为 1–5 m/s 的有限数值。reference_pressure_mpa 为有限数值。若调用端接收 L/min，则先以圆管入口面积换算成 m/s。映射后的结构压力须在求解器的 0–225 MPa 输入范围内。省略 pipe_id 时求解 liantiao 参考工况。

`GET /api/v1/network/cases` 返回管段的 `id`、`name`、`inner_diameter_mm`、预填的 `parameters` 和 `latest`。首次为 `latest: null`。成功后 `latest` 携带 `view_url`、`fields_url`、`manifest_url` 和摘要。总览表面坐标统一使用 m，压力为 Pa，Von Mises 为 MPa。字段接口保留各自 INP 的编号和单位。

总览与单管读取同一工况。工况失败时，管段继续引用最近一次成功工况。旧路径 `/api/v1/network-preview` 继续提供基于 liantiao 的归档兼容试算摘要，管网新版使用 `/api/v1/network/cases`。

提交响应带有 id 和 status_url。查询状态时可能返回 queued、running、succeeded、failed。成功后读取 manifest_url。失败时读取 error.code 和 error.message。工况尚未成功时读取结果会返回 409。每段的最近成功工况保留在服务内存，另留六个名额给在途、参考及历史任务。容量不足时优先淘汰已结束的历史任务，任务全在执行或等待时返回 429。关闭或重启服务会清空本机任务记录。

~~~powershell
$root = 'http://127.0.0.1:8766'
$payload = @{velocity_m_s=1.5; reference_pressure_mpa=10} | ConvertTo-Json
$run = Invoke-RestMethod "$root/api/v1/runs" -Method Post -ContentType 'application/json' -Body $payload
$status = Invoke-RestMethod ($root + $run.status_url)
# 继续查询，直至 succeeded 或 failed。成功后使用 $status.manifest_url。
~~~

## 固定几何与逐工况数据

结果清单包含 schema_version、id、model_id、parameters、metrics、diagnostics、geometry、files，管段工况另含 pipe_id。下载时读取该工况清单所附的几何 URL、SHA-256 和单位。liantiao 的几何亦可从 /api/v1/model 查询。URL 相对于服务根地址，支持 If-None-Match。CSV 为 UTF-8，首行字段名，数值采用十进制文本。各文件的 rows、columns、association、unit 和 url 由结果清单给出。修改模型后应重启服务。

| 清单键 | 文件内容 | 关联键 | 单位 |
| --- | --- | --- | --- |
| geometry.fluid_mesh | 流体 Abaqus INP 网格 | 节点及单元原始 ID | m |
| geometry.solid_mesh | 结构 Abaqus INP 网格 | 节点及单元原始 ID | mm |
| geometry.integration_point_info | 结构积分点参考坐标 | element_id, integration_point_id | mm |
| files.fluid_pressure | 流体单元相对压力 | cell_id，即流体 INP 单元 ID | Pa |
| files.fluid_wall_pressure | 流体壁面相对压力 | face_id | Pa |
| files.mapped_pressure | 结构接收面压力 | element_id, pressure_face | p_relative_pa 为 Pa，p_structural_mpa 为 MPa |
| files.rom_pressure | ROM 载荷面压力 | pressure_face_id | MPa |
| files.displacement | 三分量结构位移 | node_id | mm |
| files.stress | 六分量结构应力 | element_id, integration_point_id | MPa |
| files.strain | 六分量结构应变 | element_id, integration_point_id | 无量纲 |
| files.von_mises | 结构积分点 Von Mises | element_id, integration_point_id | MPa |

VTK 流体压力挂到 CellData，位移挂到结构 PointData。应力、应变和 Von Mises 与积分点坐标用复合键连接。外表面 Von Mises 采用单元内积分点最大值。liantiao 的 3700 个映射面属于原压力接收网格，随后映射到 1824 个 ROM 载荷位置。示例管段的面数随网格变化，读取清单的 rows。流体网格为 m，结构网格为 mm。

VTK 客户端可导出 fluid.vtu、solid.vtu、integration-points.vtp。C++ VTK 可分别用 vtkXMLUnstructuredGridReader 和 vtkXMLPolyDataReader 读取。文件携带 job_id、model_id、坐标单位与求解入参，可核对跨程序使用的是同一工况。

Java 和 VTK 均可接收同一个任务 ID 或各自提交工况。Java 可以用标准 HTTP 客户端下载相同清单和数据。用实际 ID 关联大字段，避免用 CSV 行号当模型 ID。

示例客户端和启动示例见 [VTK 接入](../browser-rom/vtk-client/README.md) 与 [Java 接入](../browser-rom/java-client/README.md)。

相对压力转换按 p_structural_mpa = p_relative_pa / 1e6 + reference_pressure_mpa。liantiao 的 diagnostics 提供超出训练压力范围的载荷位置数。管网示例使用预设位移模态，diagnostics 提供模型来源和载荷位置数。
