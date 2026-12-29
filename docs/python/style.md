# 配色、半径与雾化

`preset` 选择整套外观，`style` 切换球棍或空间填充。只想改某一项时，传入 `appearance=Style(...)`。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 内置风格

三套预设随包提供，无需安装 VESTA 或 Jmol。

| preset | 默认元素外观 | 球棍球半径倍率 | 键半径 |
|---|---|---|---|
| `acoord`（默认） | Jmol 配色，独立球棍半径，空间填充用 ASE 共价半径，默认深度雾化 | 1.00 | 0.085 Å |
| `vesta` | VESTA 配色、光照及显示半径 | 0.40 | 0.10 Å |
| `jmol` | 仅将 VESTA 的元素配色替换为 Jmol，其他参数与 VESTA 相同 | 0.40 | 0.10 Å |

`acoord` 的球棍直接使用 [118 种元素的 球棍显示半径](https://github.com/wxia529/acoord/blob/main/packages/acoord-python/src/acoord/_radii.py)，默认倍率为 1.00。空间填充使用 ASE 共价半径，部分重元素使用 ASE 占位值。显示半径不参与成键判断。ACoord 使用可见原子球近似环境光遮蔽，球棍和空间填充的强度分别为 0.30 和 0.45。

跨端的 `acoord.style/1` 文件仍限于 VESTA。

`vesta` 和 `jmol` 的基础配色采用 [pymatgen 的元素配色表](https://github.com/materialsproject/pymatgen/blob/v2025.6.14/src/pymatgen/vis/ElementColorSchemes.yaml)，许可见包内 LICENSE-pymatgen.txt。部分颜色按参考图校准。两套配色未收录的 110–118 号元素用中性灰。未指定显示半径的元素用 ASE 共价半径。各预设均覆盖 118 种元素。显示半径和成键距离分别处理，切换风格不改变结构和连接关系。不同程序或版本的默认参数可能有差异。

```bash
acoord --list-presets
acoord examples/1527821.cif --preset acoord --style spacefill -o output/ase.png
acoord examples/1527821.cif -o output/default.png
acoord examples/1527821.cif --preset vesta --style spacefill -o output/spacefill.png
acoord examples/1527821.cif --preset jmol --style ball-stick -o output/jmol.png
acoord POSCAR --view side --size 2400 1200 --no-cell -o output/side.png
acoord DELTA_CHG --iso 0.001 --unit bohr --mode back --size 1920 960 --ss 2 -o output/back.png
```

## 临时切换或保存外观

将 `structure.cif` 换成你的输入文件。`render` 的参数只影响一次输出，`with_preset` 返回独立视图，`configure` 会更新当前场景。

```python
from acoord import list_presets, load, render

print(list_presets())
scene = load("structure.cif", preset="vesta")
print(scene.counts, len(scene.bonds), scene.preset)
# 只为这张图切换风格
render(scene, "output/jmol.png", preset="jmol")
# 创建共享结构的另一份视图
other = scene.with_preset("jmol")
# 持续更改当前场景的风格
scene.configure(preset="vesta")
image = render(scene, "output/top.png", style="spacefill")
render(scene, "output/side.png", view="side", cell=False)
# 单次调用也可以直接输入路径或 ASE Atoms
render("structure.cif", "output/ball.png", size=(1600, 1600))
```

## 组合风格与本地覆盖

Python 的 `appearance` 接受一套 `Style`。用 `style` 选择球棍或空间填充，`preset` 和 `appearance` 二选一。成键规则、晶胞边界、等值面阈值、相机姿态和输出尺寸独立于外观。

```python
from acoord import Style, load, render

paper = Style("acoord", name="Paper")
paper.atoms.colors = "vesta"
paper.atoms.colors.elements["O"] = "#D63F40"
paper.atoms.radii.scale = 1.05
paper.atoms.spacefill = "ase"
paper.bonds.radius = 0.08
paper.lighting.use("acoord")
paper.lighting.ambient = 0.48
paper.lighting.direction = [-0.4, 0.5, 1]
paper.cell.node_size = 4
paper.axes.scale = 0.85
paper.camera.fit = 0.88
paper.override(element="Y", scale=1.15)

scene = load("examples/1527821.cif")
render(scene, "paper.png", appearance=paper, rotate=(20, -15, 0))
paper.save("paper.acoord-style.json")
paper.save("fixed.acoord-style.json", frozen=True)
scene.configure(appearance=Style.load("fixed.acoord-style.json"))
scene.save("paper-scene.json")
```

`Style.components()` 列出可选子方案。可用 `paper.diff()` 查看显式改动，`paper.resolve()` 查看完整参数。`paper.lighting.reset()` 只重置灯光，`paper.reset()` 重置所有改动。列表通过整体赋值、`override()` 或 `layer()` 更新。

- 配色支持 `jmol`、`vesta`、`scientific`、`nature`、`mineral`。球棍半径可选 `acoord` 或 `vesta`，空间填充半径可选 `ase` 或 `vesta`。各自的 `elements` 表以元素符号索引，半径单位为 Å。
- `lighting.ao` 和 `lighting.spacefill_ao` 分别控制两种模型的环境光遮蔽。VESTA 默认使用正面光，启用遮蔽或改变光向会使用方向光着色。`cell` 的 `screen` 模式用像素线宽，`world` 模式用 Å 表示圆柱半径。`axes.visible = False` 可关闭坐标轴。
- 原子覆盖按元素、位点、周期镜像、显示索引依次生效。同级后写的字段优先，已有的 `scene.style(...)` 最后应用。索引从 0 开始。可用 `scene.add_image(0, (2,0,0))` 添加周期像，再用 `paper.override(site=0, image=[2,0,0], visible=False)` 单独隐藏。用 `paper.override(bond=0, color="#406080", radius=0.12)` 设置指定键。依赖索引的规则只适合对应结构。
- `acoord.style/2` 的 Linked 保存基准预设和显式配置，Frozen 保存解析后的 118 元素表、模型标识和参数。加载 Frozen 后重置会回到冻结值。场景 `acoord/1` 内嵌冻结外观。旧 `acoord.style/1` 可用 `Style.load` 提取可复用外观，用 `load_figure` 还原原来的边界和视角。Desktop 和 VS Code 当前仍使用旧版风格文件。

## 独立设置雾化

此功能使用[与 Gallery 同步的源码安装方式](/gallery/)。PyPI 0.3.0 尚未包含 `Style.fog`。

ACoord 默认采用 `depth`（D5d）。以当前显示的最近原子中心为起点，以显示原子中心的最大间距为尺度。前 15% 保持原色，之后按深度线性混入白色。正视单层结构时所有原子都保持清晰。每个球使用一个权重，实线键在两端原子间连续过渡。晶胞、坐标轴和等值面本身不参与雾化。

```python
from ase.build import molecule
from acoord import Style, render

scene = molecule("CH3OH")
paper = Style("vesta")
paper.fog.use("depth")       # 保留 VESTA 的配色和灯光
paper.fog.strength = 0.50    # 非负，控制保护区之后的淡化速度
paper.fog.clear_zone = 0.15  # 取值 0 到 1
render(scene, "depth.png", appearance=paper)
paper.fog.mode = "none"      # 关闭雾化
paper.fog.reset()            # 恢复当前预设的雾化
```

VESTA 和 Jmol 默认使用 `classic`，按片元深度计算。普通场景的 `strength` 和 `start` 为 0.30 和 0.428，包含等值面时使用 `volume_strength` 和 `volume_start`，分别为 0.012 和 0.5。用 `Style("acoord", fog="classic")` 可单独切换到这套参数。旧冻结配置和旧场景沿用原有雾化。

## 任意角度与局部样式

先用 --list-atoms 查看编号，再用一个或多个 --set 指定局部样式。下面的命令会在空间填充图中将第一个晶胞位点及其周期像改成蓝色球棍，并把球半径提高 20%。

```bash
acoord structure.cif --list-atoms
acoord structure.cif --style spacefill --rotate 25 -20 10 \
  --set '{"site":0,"style":"ball-stick","scale":1.2,"color":"#3485be"}' \
  --save-scene figure.json -o figure.png
acoord figure.json -o replay.png
acoord figure.json --rotate 0 45 30 --no-cell -o alternate.png
```

先应用 view 基准视角，再绕晶胞中心按固定画面 X、Y、Z 顺序作右手旋转，单位为度。X 向右、Y 向上、Z 朝向观察者。正的 Z 角使画面逆时针旋转。新角度覆盖旧角度。原子、晶胞、键和等值面同步旋转，光源在画面中固定。

| 选择参数 | 含义 |
|---|---|
| element | 元素符号或符号列表 |
| site | 对称展开后的晶胞位点编号，包含它的周期像 |
| index | 单独的显示原子编号，允许精确指定某个边界像 |
| image | 相对当前晶胞的整数平移 (a, b, c)，可与 site 组合定位一个镜像 |
| frac | 分数坐标范围，例如 `{"c":[0.5,1.2]}`，包含端点且不折回晶胞 |
| cart | 场景笛卡尔坐标范围，单位 Å。例如 `{"x":[-1,2],"z":[0,4]}`，包含端点 |
| within | `(中心, 距离上限)`，单位 Å，包含中心和边界。例如 `within=(43, 2.1)` |
| bonded_to | 与给定端点直接相连的显示实例，包含虚线和手动键，按当前连接关系选择 |
| fragment | 从指定端点沿键可达的整个片段，包含中心和隐藏原子，独立区分周期镜像 |
| coordination | 可绘制的键数，例如 `3` 或闭区间 `(2, 4)`。只匹配启用显示的原子 |
| source_id | 原始输入的原子标识或标识列表 |

编号从 0 开始，site 和 index 均可传列表。同一规则中不同条件取交集，省略全部选择条件代表所有原子。style 可选 ball-stick 或 spacefill，color 支持十六进制或 0 到 1 的 RGB，radius 是显示半径（Å），scale 是对当前画法默认半径的倍率，两者只能选一个。visible 控制原子及其相连键。两端均可见且至少一端为球棍时显示键。规则按顺序应用，后面的同类属性覆盖前面的设置。

`within`、`bonded_to` 和 `fragment` 的中心可用整数 site 指定零镜像，或用 `(site, (a, b, c))` 定位一个已显示的镜像。默认距离按实际场景坐标计算。只对 `within` 可配合整数中心使用 `mic=True`，在周期方向取最短距离，保留所有满足条件的显示副本。若每个位点只希望返回零镜像，再加 `image=(0, 0, 0)`。

`fragment` 按当前有限场景中的全部连接查找。`coordination` 按选择当时的显示设置统计键，计入可见的虚线和手动键，排除隐藏的键、连接隐藏原子的键和两端均为空间填充的键。相机遮挡不影响计数，边界处的结果取决于已补全的镜像。两项均先在全场景中计算，再与元素等条件取交集。通过 `scene.style` 或 `--set` 应用时固定本次命中的实例。

```python
from acoord import load

scene = load("examples/cumof.cif")
print(scene.select(element="N", within=(43, 2.1), mic=True, image=(0, 0, 0)))
print(scene.select(fragment=(51, (0, -1, 0)), element="Cu"))
print(scene.select(element="Cu", coordination=(2, 4)))
scene.style(bonded_to=43, color="#147d89")
```

## 在 Desktop、VS Code 和 Python 中复用 VESTA 风格

在桌面端的「显示样式 → VESTA 绘图」或 VS Code 工具栏的 VESTA 窗口中保存风格，使用同一份 `.acoord-style.json` 绘制其他晶体。下面的示例将 V 设为蓝色，Y 放大 1.75 倍。

```bash
acoord examples/1527821.cif --config examples/yvo4.acoord-style.json --size 1440 1440 --ss 3 -o yvo4.png
```

```python
from acoord import load_figure, render

scene = load_figure("examples/1527821.cif", "examples/yvo4.acoord-style.json")
render(scene, "yvo4.png", size=(1440, 1440), ss=3)
```

`acoord.style/1` 要求指定 preset（vesta）、boundary（cell、closed、complete）、style（ball-stick、spacefill）、view（top、side、end）、cell（布尔值）和 rotate（三个角度，单位为度，范围为 ±360）。可选的 elements 按元素覆盖 color（#RRGGBB）和 scale（大于 0 且不超过 100）。缺席元素的规则保留供其他晶体使用。完整场景仍使用 `acoord/1`，包含坐标和显示位置。

三端共用本包中的 vesta.json、geometry.json 及共享 GLSL 着色器。颜色表来自 pymatgen v2025.6.14，见 LICENSE-pymatgen.txt。共价半径固定为 ASE 3.29.0 的数据，避免不同环境改变边界成键。跨端对照步骤见[跨端 VESTA 指南](/vesta)。


## VESTA 渲染参数

- VESTA 和 Jmol 风格下，空间填充采用预设显示半径，球棍采用其 0.4 倍，双色键半径 0.10 Å，分色位置从中点沿键方向偏移 0.5 倍球半径之差。晶胞线为黑色，半径 0.011 Å。
- VESTA 预设使用环境项 0.30、漫反射 0.70、球高光 0.80、指数 25.6，键高光 0.90、指数 108。以最长晶格矢量的长度 L 归一化相对晶胞中心的观察坐标，高光半程向量为 normalize(−0.148 x/L, −0.148 y/L, 1)，雾化权重为 clamp(0.30 × (0.428 − z/L), 0, 1)。这些参数由参考图估计。体数据场景沿用 0.012 × (0.50 − z)。
