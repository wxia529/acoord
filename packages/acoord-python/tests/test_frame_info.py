"""Source ordinals, optional simulation metadata and trajectory file safety."""

import json
import os
import tempfile
import unittest
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.io import write

from acoord import FrameInfo, iter_frames, load, render, render_frames, render_many


def moving_atoms():
    return [
        Atoms(
            "He",
            positions=[[i, 0, 0]],
            info={"step": i * 250, "time": i * 10.5, "time_unit": "fs"},
        )
        for i in range(6)
    ]


class FrameMetadata(unittest.TestCase):
    def test_extxyz_to_scene_to_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "motion.extxyz"
            path = Path(tmp) / "scene.json"
            write(source, moving_atoms())
            frames = list(iter_frames(source, start=2, step=3))
            self.assertEqual([index for index, _ in frames], [2, 5])
            for index, scene in frames:
                expected = FrameInfo(index, index * 250, index * 10.5, "fs")
                self.assertEqual(FrameInfo.from_metadata(scene.metadata), expected)
                scene.save(path)
                self.assertEqual(FrameInfo.from_metadata(load(path).metadata), expected)

    def test_optional_fields_and_invalid_input(self):
        frame = Atoms("He", info={"step": np.int64(0), "time": np.float32(0.5)})
        _, scene = next(iter_frames([frame], coordinates="input"))
        info = FrameInfo.from_metadata(scene.metadata)
        self.assertEqual(info, FrameInfo(0, 0, 0.5))
        self.assertEqual(
            json.loads(json.dumps(info.to_metadata())), {"frame": 0, "step": 0, "time": 0.5}
        )
        self.assertEqual(FrameInfo(3).to_metadata(), {"frame": 3})
        self.assertIsNone(FrameInfo.from_metadata(load(Atoms("He")).metadata))
        for data in ({"step": True}, {"step": 1.5}, {"time": np.inf}, {"time_unit": "  "}):
            with self.subTest(data=data), self.assertRaisesRegex(ValueError, "Frame 1"):
                list(iter_frames([frame, Atoms("He", info=data)]))

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_results_and_warnings_use_source_numbers(self):
        sources = [s for _, s in iter_frames(moving_atoms(), start=2, step=3)]
        opts = {"size": (80, 80), "ss": 1, "return_result": True}
        with self.assertWarnsRegex(UserWarning, "Frame 5 extends"):
            first, last = render_many(sources, camera="first", **opts)
        self.assertEqual(first.frame, FrameInfo(2, 500, 21, "fs"))
        self.assertEqual(last.frame, FrameInfo(5, 1250, 52.5, "fs"))
        self.assertTrue(last.clipped)
        self.assertIsNone(render(Atoms("He"), **opts).frame)

    @unittest.skipUnless(os.getenv("ACOORD_RENDER_TESTS") == "1", "requires OpenGL")
    def test_overwrite_never_replaces_the_trajectory(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "motion.extxyz"
            write(path, moving_atoms())
            original = path.read_bytes()
            os.link(path, Path(tmp) / "frame_0000.png")
            with self.assertRaisesRegex(ValueError, "separate"):
                render_frames(path, tmp, size=(80, 80), ss=1, overwrite=True)
            self.assertEqual(original, path.read_bytes())
