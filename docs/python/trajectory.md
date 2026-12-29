# 轨迹与动画

先检查帧范围和跨胞运动，再选择逐帧输出、GIF 或 MP4。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 轨迹与跨胞运动

```python
from acoord import iter_frames, render_frames

for index, scene in iter_frames("XDATCAR", stop=100, step=5, coordinates="unwrap"):
    print(index, scene.positions[0])

count = render_frames("XDATCAR", "frames", start=0, stop=100, step=5,
                      coordinates="unwrap", size=(800, 600), ss=2)
```

`render_frames` 默认使用 `locked`，返回保存张数。按源帧编号生成 `frame_0000.png`、`frame_0005.png` 等，终点不包含在内。默认拒绝覆盖已有图片，Python 可显式传入 `overwrite=True`。帧编号不代表物理时间。标准未压缩 XYZ、ExtXYZ 和 VASP 5 Direct XDATCAR 按帧交给 ASE 解码。ASE traj 等其他格式使用 `ase.io.iread`，实际缓存由对应读取器决定。也可传入 ASE Atoms 迭代器或工厂函数。

逐帧格式由 `render_frames(..., frame_format="tiff", dpi=300)` 或 `--frames frames --frame-format tiff --dpi 300` 指定，可选 `png`（默认）、`tif`、`tiff`、`pdf`。每帧生成一个独立文件。GIF 和 MP4 使用像素尺寸和帧率，无需设置打印分辨率。

## 选择跨胞处理方式

- `wrapped` 默认折回周期方向，沿用 `boundary` 的晶胞补全规则。
- `input` 保留文件坐标，适用于已经展开的轨迹。单图也可用 `load(..., wrap=False)`。
- `unwrap` 在当前周期晶格中用上一帧沿周期方向的分数坐标作参考，按最小镜像连续展开。跳帧输出仍读取中间帧。后两种模式只按实际显示位置成键，关闭自动周期补全。

测量和展开共用最小镜像计算。计算仅在周期矢量张成的空间内约化晶格和搜索相邻镜像，保留绘图晶胞及开放方向的位移。仅改变非周期真空矢量的倾角不会平移原子。

`iter_frames` 生成的场景随 JSON 保存源帧信息。通过 `render` 或 `render_many` 获取结果时，`r.frame.index` 是从零开始的源帧号，裁切警告也使用该编号。`r.frame.step`、`r.frame.time`、`r.frame.time_unit` 分别保留 ASE `Atoms.info` 中同名的原始模拟步数、时间值和单位，缺项为 `None`。它们独立于抽帧间隔和视频帧率。普通场景的 `r.frame` 为 `None`。

## 追踪原子身份

有稳定 ID 时按 ID 匹配，缺失时要求原子数和元素顺序不变，无法检测同元素互换。仅有折回坐标时无法唯一确定大步长运动，半胞附近应检查采样间隔。展开追踪单个原子的位移，不自动拼合首帧中已被晶界切开的分子。

```bash
acoord XDATCAR --frames frames --start 0 --stop 100 --step 5 --coordinates unwrap --camera locked
```

## GIF 与 MP4

```bash
acoord trajectory.extxyz --video preview.gif --fps 12 --step 5 --size 640 480 --ss 1
acoord XDATCAR --video motion.mp4 --fps 24 --coordinates unwrap --camera locked
python examples/torsion.py output/ethane.gif
```

```python
from acoord import encode_video, render_many, render_video

render_video("trajectory.xyz", "motion.gif", stop=100, step=2, fps=12, size=(640, 480))
# 也可传入等尺寸的 Pillow 图像迭代器，便于在编码前逐帧添加标注
images = render_many(["initial.cif", "final.cif"], camera="locked", size=(640, 480))
encode_video(images, "compare.gif", fps=1)
```

- `render_video` 和 `render_frames` 的选帧、跨胞、相机参数一致。命令行每次选择 `--frames` 或 `--video`。播放速率默认 12 帧/秒，独立于模拟时间步长。两个编码函数均返回写入帧数，逐帧消费并关闭输入迭代器，默认拒绝覆盖已有文件。Python 可显式传入 `overwrite=True`。
- GIF 只需 Pillow，循环播放，延时按累计时间取整到 0.01 秒。MP4 需要带 libx264 的 FFmpeg，可以指定 `--ffmpeg` 或 `ffmpeg=` 路径。为兼容 yuv420p，奇数宽高在右侧或下侧补一个像素。PNG 和 GIF 均可在没有 FFmpeg 时输出。
- `examples/torsion.py` 使用 ASE 构造乙烷，刚性转动一个甲基，以两颗着色的氢标识所测的二面角。脚本将三维测量值逐帧写入 GIF 或 MP4。这是合成构象扫描，帧号没有对应的物理时间。


## 测量批量渲染性能

用 `python examples/benchmark_frames.py 100` 和 `python examples/benchmark_frames.py 1000` 分别在新进程中测量合成水分子序列。结果包含预扫描、首帧、后续平均时间及 Linux、macOS、Windows 的进程峰值内存。加 `--maps` 同时回读深度与原子 ID，加 `--json` 输出可比较的数值。可用 `--backend` 选择要测试的后端。
