# Java 工况接入示例

需要 JDK 11 或更新版本。先启动 `browser-rom/Start-ROM.cmd`，在项目根目录执行以下命令。命令使用 JDK 自带的 HTTP 客户端和 Java 源码运行方式。

```powershell
$java = 'java'  # 如果 java 不在 PATH 中，填入 JDK 的完整路径，例如 D:\jdk-24.0.1\bin\java.exe

# 新建工况，入口流速 1.5 m/s、工作基准压力 10 MPa
& $java .\browser-rom\java-client\RomClient.java --submit 1.5 10 .\build\java-rom-submit

# 用输出中的实际工况 ID 复用同一份结果，例如复用 VTK 已提交的工况
$runId = Read-Host '工况 ID'
& $java .\browser-rom\java-client\RomClient.java --run $runId .\build\java-rom-reuse
```

默认服务地址为 `http://127.0.0.1:8766`。可通过进程环境变量 `ROM_API_ORIGIN` 指定服务地址。客户端查询排队、运行和完成状态，最长等待工况 5 分钟，单个文件下载最长 2 分钟。服务返回失败时，客户端报告错误代码和原因并以非零状态退出。

指定一个尚不存在的输出目录。客户端下载两份固定网格、积分点坐标以及工况 CSV，并用清单中的 SHA-256 核对固定几何。完成后在目录内保存 `manifest.json`。若下载中途失败，已成功下载的文件留在目录内，可以用同一工况 ID 换新目录重试。

控制台示范按 `cell_id` 读取流体单元 1 的相对压力，以及按 `(element_id, integration_point_id)` 将 Von Mises 结果与固定积分点坐标关联。调用方可在 `manifest.json` 读取字段的关联键、单位、列名和行数，并按模型 ID 与 SHA-256 复用固定几何。接口字段见 [工况接口 v1](../../docs/ROM_API.md)。
