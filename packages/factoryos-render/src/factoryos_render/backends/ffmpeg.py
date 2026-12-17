"""
FFmpeg Backend for FactoryOS Render Engine.
Manages FFmpeg discovery, pipes raw RGBA frames to encoder, handles audio mixing,
and enforces atomic commits (write to .tmp -> validate -> rename).
"""

import os
import sys
import math
import json
import shutil
import hashlib
import subprocess
from pathlib import Path
from typing import Optional, Dict, Any, List, Tuple
from ..contracts.receipt import RenderValidationResult
from ..captions.burn import subtitle_filter_args

# -4 dBFS ceiling keeps inter-sample true peaks under the -1 dBTP gate.
LOUDNESS_LIMIT = 0.631

class FFmpegBackend:
    def __init__(self, explicit_path: Optional[str] = None):
        self.ffmpeg_path = self._discover_ffmpeg(explicit_path)

    def _discover_ffmpeg(self, explicit_path: Optional[str] = None) -> str:
        # 1. Explicit path parameter
        if explicit_path and os.path.exists(explicit_path):
            return explicit_path

        # 2. FACTORYOS_FFMPEG_PATH env var
        env_path = os.environ.get("FACTORYOS_FFMPEG_PATH")
        if env_path and os.path.exists(env_path):
            return env_path

        # 3. System PATH ffmpeg
        which_ffmpeg = shutil.which("ffmpeg")
        if which_ffmpeg:
            return which_ffmpeg

        # 4. imageio-ffmpeg bundled binary if installed
        try:
            import imageio_ffmpeg
            bundled = imageio_ffmpeg.get_ffmpeg_exe()
            if bundled and os.path.exists(bundled):
                return bundled
        except ImportError:
            pass

        return "ffmpeg"  # fallback string for error diagnosis

    def is_available(self) -> bool:
        try:
            res = subprocess.run([self.ffmpeg_path, "-version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            return res.returncode == 0
        except Exception:
            return False

    def get_version(self) -> str:
        try:
            res = subprocess.run([self.ffmpeg_path, "-version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            if res.returncode == 0 and res.stdout:
                return res.stdout.splitlines()[0]
        except Exception:
            pass
        return "Unknown FFmpeg"

    def _video_encode_args(
        self, preset: str = "fast", crf: int = 20, ass_path: Optional[str] = None
    ) -> List[str]:
        """
        Build the video encoder portion of the FFmpeg command.

        Default remains libx264. Remote AMD workers can opt into VAAPI with:
          FACTORYOS_VIDEO_ENCODER=h264_vaapi
          FACTORYOS_VAAPI_DEVICE=/dev/dri/renderD128

        ``ass_path`` burns an ASS karaoke file via libass on the libx264 path;
        hardware encoders fail closed because their ``-vf format=...,hwupload``
        chain cannot host the subtitle filter without a separate pass.
        """
        encoder = os.environ.get("FACTORYOS_VIDEO_ENCODER", "libx264").strip()
        if ass_path and encoder != "libx264":
            raise ValueError(
                f"ASS caption burn-in requires the libx264 encoder; "
                f"{encoder!r} cannot combine with -vf ass."
            )
        if encoder == "h264_vaapi":
            device = os.environ.get(
                "FACTORYOS_VAAPI_DEVICE",
                "/dev/dri/renderD128",
            )
            qp = os.environ.get("FACTORYOS_VAAPI_QP", "23")
            return [
                "-vaapi_device",
                device,
                "-vf",
                "format=nv12,hwupload",
                "-c:v",
                "h264_vaapi",
                "-qp",
                qp,
            ]

        if encoder == "libx264":
            return [
                *subtitle_filter_args(ass_path),
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-preset",
                preset,
                "-crf",
                str(crf),
                "-colorspace",
                "bt709",
                "-color_range",
                "tv",
                # Output-side -color_primaries/-color_trc are ignored by libx264 in
                # FFmpeg 7+; the VUI tags must be set through the encoder itself.
                "-x264-params",
                "colorprim=bt709:transfer=bt709:colormatrix=bt709",
            ]

        return [
            "-c:v",
            encoder,
            "-pix_fmt",
            "yuv420p",
            "-preset",
            preset,
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-colorspace",
            "bt709",
            "-color_range",
            "tv",
        ]

    def _atempo_chain(self, playback_rate: float) -> List[str]:
        rate = min(100.0, max(0.01, float(playback_rate or 1.0)))
        filters: List[str] = []
        # FFmpeg atempo accepts 0.5..2.0 per filter; chain for extreme rates.
        while rate > 2.0:
            filters.append("atempo=2.0")
            rate /= 2.0
        while rate < 0.5:
            filters.append("atempo=0.5")
            rate /= 0.5
        if abs(rate - 1.0) > 1e-6:
            filters.append(f"atempo={rate:.8f}")
        return filters

    def _mp4_mux_args(self) -> List[str]:
        # movflags faststart satisfies G9; the 1/48000 movie timescale makes
        # the audio edit list exact so G11 sample counts match to the sample.
        return [
            "-movflags", "+faststart",
            "-movie_timescale", "48000",
            "-video_track_timescale", "15360",
        ]

    def _append_audio_inputs(
        self,
        cmd: List[str],
        *,
        audio_tracks: Optional[List[Dict[str, Any]]],
        legacy_audio_path: Optional[str],
        legacy_audio_start_seconds: float,
        duration_seconds: float,
        fps: int = 30,
    ) -> None:
        # F06 verifies sample-exact audio: the master must carry exactly
        # frames*1600 samples at 48 kHz, so pad/trim in the filter graph.
        base_chain = "aresample=48000,aformat=channel_layouts=stereo"
        tail_chain = ""
        if duration_seconds > 0:
            expected_samples = int(round(duration_seconds * fps)) * int(
                round(48000 / max(1, fps))
            )
            tail_chain = (
                f",apad=whole_len={expected_samples},"
                f"atrim=end_sample={expected_samples}"
            )
        norm_chain = base_chain + tail_chain
        tracks = list(audio_tracks or [])
        if not tracks and legacy_audio_path:
            tracks = [{
                "audio_path": legacy_audio_path,
                "start_seconds": legacy_audio_start_seconds,
                "duration_seconds": duration_seconds,
                "volume": 1.0,
                "source_in_seconds": 0.0,
                "source_duration_seconds": None,
                "playback_rate": 1.0,
                "fade_in_seconds": 0.0,
                "fade_out_seconds": 0.0,
            }]

        valid_tracks = [
            track for track in tracks
            if track.get("audio_path") and os.path.exists(str(track.get("audio_path")))
        ]
        if not valid_tracks:
            cmd.extend([
                "-f", "lavfi",
                "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
                "-af", norm_chain,
                "-map", "0:v:0",
                "-map", "1:a:0",
            ])
            return

        filters: List[str] = []
        labels: List[str] = []
        input_args: List[str] = []
        for offset, track in enumerate(valid_tracks, start=1):
            source_in = max(0.0, float(track.get("source_in_seconds") or 0.0))
            if source_in > 0:
                input_args.extend(["-ss", f"{source_in:.6f}"])
            input_args.extend(["-i", str(track["audio_path"])])

            timeline_duration = max(
                0.001,
                min(
                    duration_seconds,
                    float(track.get("duration_seconds") or duration_seconds),
                ),
            )
            playback_rate = max(0.01, float(track.get("playback_rate") or 1.0))
            source_duration = track.get("source_duration_seconds")
            if source_duration is None:
                source_duration = timeline_duration * playback_rate
            source_duration = max(0.001, float(source_duration))

            label = f"a{offset - 1}"
            labels.append(f"[{label}]")
            chain = [
                f"[{offset}:a]atrim=duration={source_duration:.6f}",
                "asetpts=PTS-STARTPTS",
                *self._atempo_chain(playback_rate),
            ]
            volume = min(8.0, max(0.0, float(track.get("volume") or 0.0)))
            if abs(volume - 1.0) > 1e-6:
                chain.append(f"volume={volume:.6f}")

            fade_in = max(0.0, float(track.get("fade_in_seconds") or 0.0))
            fade_out = max(0.0, float(track.get("fade_out_seconds") or 0.0))
            if fade_in > 0:
                chain.append(f"afade=t=in:st=0:d={min(fade_in, timeline_duration):.6f}")
            if fade_out > 0:
                fade_start = max(0.0, timeline_duration - fade_out)
                chain.append(
                    f"afade=t=out:st={fade_start:.6f}:d={min(fade_out, timeline_duration):.6f}"
                )

            start_seconds = max(0.0, float(track.get("start_seconds") or 0.0))
            if start_seconds > 0:
                chain.append(f"adelay={int(round(start_seconds * 1000))}:all=1")
            filters.append(",".join(chain) + f"[{label}]")

        if len(labels) == 1:
            mix_prefix = ";".join(filters) + f";{labels[0]}"
        else:
            mix_inputs = "".join(labels)
            mix_prefix = (
                ";".join(filters)
                + f";{mix_inputs}amix=inputs={len(labels)}:duration=longest"
                ":dropout_transition=0,"
            )

        # A static gain hits -14 LUFS without the filter latency loudnorm
        # adds, which would otherwise shift the AAC edit list off-sample.
        gain = self._loudness_gain(input_args, mix_prefix + base_chain)
        gain_chain = (
            f",volume={gain:.2f}dB,alimiter=limit={LOUDNESS_LIMIT}:level=false:latency=true"
            if gain is not None
            else ""
        )
        cmd.extend(input_args)
        cmd.extend([
            "-filter_complex",
            f"{mix_prefix}{base_chain}{gain_chain}{tail_chain}[aout]",
            "-map", "0:v:0",
            "-map", "[aout]",
        ])

    def _loudness_gain(self, input_args: List[str], graph: str) -> Optional[float]:
        """Return the dB gain that brings the final audio chain to -14 LUFS.

        The limiter is non-linear, so the gain is solved by measuring the real
        chain (gain + limiter) and correcting up to twice. A single open-loop
        measurement under-shoots whenever the limiter engages.

        The pad/trim tail is deliberately excluded: `apad` before `loudnorm`
        skews the integrated reading upward by >2 dB (measured), while it does
        not change the muxed file's loudness at all.
        """
        def measure(candidate: float) -> Optional[float]:
            chain = (
                f"{graph},volume={candidate:.2f}dB,alimiter=limit={LOUDNESS_LIMIT}"
                ":level=false:latency=true"
            )
            probe = [
                self.ffmpeg_path,
                "-hide_banner",
                "-nostats",
                # Dummy video input so audio stream indices match the real command.
                "-f", "lavfi",
                "-i", "color=c=black:s=2x2:r=1:d=0.1",
                *input_args,
                "-filter_complex",
                f"{chain},loudnorm=I=-14:TP=-1.0:LRA=11:print_format=json[probe]",
                "-map", "[probe]",
                "-f", "null",
                "-",
            ]
            try:
                res = subprocess.run(
                    probe, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True
                )
            except OSError:
                return None
            start = res.stderr.rfind("{")
            end = res.stderr.rfind("}")
            if start == -1 or end <= start:
                return None
            try:
                measured = float(json.loads(res.stderr[start:end + 1]).get("input_i"))
            except (TypeError, ValueError):
                return None
            return measured if math.isfinite(measured) else None

        gain = measure(0.0)
        if gain is None:
            return None
        gain = max(-24.0, min(24.0, -14.0 - gain))
        for _ in range(2):
            measured = measure(gain)
            if measured is None:
                return None
            error = -14.0 - measured
            if abs(error) <= 0.2:
                break
            gain = max(-24.0, min(24.0, gain + error))
        return gain

    def open_pipe_encoder(
        self,
        output_temp_path: str,
        width: int = 1080,
        height: int = 1920,
        fps: int = 30,
        crf: int = 20,
        preset: str = "fast",
        audio_path: Optional[str] = None,
        duration_seconds: Optional[float] = None,
        audio_start_seconds: float = 0.0,
        audio_tracks: Optional[List[Dict[str, Any]]] = None,
        captions_ass_path: Optional[str] = None,
    ) -> subprocess.Popen:
        """
        Spawns ffmpeg process that accepts raw RGBA frames over stdin.
        Audio source spans, playback rate, fades and timeline offsets are lowered here.
        """
        duration = float(duration_seconds or 0.0)
        cmd = [
            self.ffmpeg_path,
            "-y",
            "-loglevel", "error",
            "-f", "rawvideo",
            "-vcodec", "rawvideo",
            "-s", f"{width}x{height}",
            "-pix_fmt", "rgba",
            "-r", str(fps),
            "-i", "-",
        ]
        self._append_audio_inputs(
            cmd,
            audio_tracks=audio_tracks,
            legacy_audio_path=audio_path,
            legacy_audio_start_seconds=audio_start_seconds,
            duration_seconds=duration,
            fps=fps,
        )
        cmd.extend(self._video_encode_args(preset=preset, crf=crf, ass_path=captions_ass_path) + [
            "-c:a", "aac",
            "-b:a", "192k",
            "-ar", "48000",
            "-ac", "2",
        ] + self._mp4_mux_args())
        if duration > 0:
            # A frame count (not -t) keeps frames == round(duration*fps), which
            # is what the sample-exact audio pad/trim was computed from.
            cmd.extend(["-frames:v", str(int(round(duration * fps)))])
        cmd.append(output_temp_path)
        return subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

    def encode_static_scene(
        self,
        frame_png_path: str,
        output_temp_path: str,
        duration_seconds: float,
        fps: int = 30,
        audio_path: Optional[str] = None,
        audio_start_seconds: float = 0.0,
        audio_tracks: Optional[List[Dict[str, Any]]] = None,
        crf: int = 20,
        preset: str = "fast",
        captions_ass_path: Optional[str] = None
    ) -> None:
        """
        Fast-path static scene encoder. Audio uses the same timing lowering as dynamic renders.
        """
        duration = float(duration_seconds)
        cmd = [
            self.ffmpeg_path,
            "-y",
            "-loglevel", "error",
            "-loop", "1",
            "-i", frame_png_path,
        ]
        self._append_audio_inputs(
            cmd,
            audio_tracks=audio_tracks,
            legacy_audio_path=audio_path,
            legacy_audio_start_seconds=audio_start_seconds,
            duration_seconds=duration,
            fps=fps,
        )
        cmd.extend(self._video_encode_args(preset=preset, crf=crf, ass_path=captions_ass_path) + [
            "-r", str(fps),
            "-c:a", "aac",
            "-b:a", "192k",
            "-ar", "48000",
            "-ac", "2",
        ] + self._mp4_mux_args() + [
            "-frames:v", str(int(round(duration * fps))),
            output_temp_path,
        ])
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"FFmpeg static scene encode failed: {res.stderr}")

    def concatenate_scenes(
        self,
        scene_paths: List[str],
        output_temp_path: str,
        bgm_path: Optional[str] = None,
        bgm_volume: float = 0.2
    ) -> None:
        """
        Concatenates multiple scene MP4 files into output_temp_path.
        """
        list_file = output_temp_path + ".txt"
        with open(list_file, "w", encoding="utf-8") as f:
            for p in scene_paths:
                clean = os.path.abspath(p).replace("\\", "/")
                f.write(f"file '{clean}'\n")

        try:
            cmd = [
                self.ffmpeg_path,
                "-y",
                "-f", "concat",
                "-safe", "0",
                "-i", list_file,
                "-c", "copy",
                *self._mp4_mux_args(),
                output_temp_path
            ]
            res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            if res.returncode != 0:
                raise RuntimeError(f"FFmpeg concat failed: {res.stderr}")
        finally:
            if os.path.exists(list_file):
                os.remove(list_file)

    def validate_mp4(self, file_path: str) -> RenderValidationResult:
        """
        Authoritatively inspect physical MP4 file.
        """
        if not os.path.exists(file_path):
            return RenderValidationResult(
                is_valid=False,
                file_exists=False,
                file_size_bytes=0,
                duration_seconds=0.0,
                width=0,
                height=0,
                has_video_stream=False,
                has_audio_stream=False,
                codec="",
                errors=["File does not exist"]
            )

        file_size = os.path.getsize(file_path)
        if file_size < 1024:
            return RenderValidationResult(
                is_valid=False,
                file_exists=True,
                file_size_bytes=file_size,
                duration_seconds=0.0,
                width=0,
                height=0,
                has_video_stream=False,
                has_audio_stream=False,
                codec="",
                errors=["File size too small (< 1KB)"]
            )

        # Inspect using ffmpeg -i
        cmd = [self.ffmpeg_path, "-i", file_path]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        stderr = res.stderr

        has_video = "Video:" in stderr
        has_audio = "Audio:" in stderr
        duration = 0.0
        width = 0
        height = 0
        codec = ""
        errors: List[str] = []

        for line in stderr.splitlines():
            if "Duration:" in line:
                try:
                    part = line.split("Duration:")[1].split(",")[0].strip()
                    h, m, s = part.split(":")
                    duration = float(h) * 3600 + float(m) * 60 + float(s)
                except Exception:
                    pass
            if "Video:" in line:
                try:
                    # e.g. Video: h264 (High) (avc1 / ...), yuv420p(progressive), 1080x1920
                    codec_part = line.split("Video:")[1].split(",")[0].strip()
                    codec = codec_part
                    for token in line.split(","):
                        token = token.strip()
                        if "x" in token:
                            parts = token.split(" ")[0].split("x")
                            if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                                width = int(parts[0])
                                height = int(parts[1])
                except Exception:
                    pass

        if not has_video:
            errors.append("No video stream found")
        if duration <= 0.05:
            errors.append("Invalid or zero duration")

        is_valid = len(errors) == 0

        return RenderValidationResult(
            is_valid=is_valid,
            file_exists=True,
            file_size_bytes=file_size,
            duration_seconds=duration,
            width=width,
            height=height,
            has_video_stream=has_video,
            has_audio_stream=has_audio,
            codec=codec,
            errors=errors
        )

    def calculate_sha256(self, file_path: str) -> str:
        h = hashlib.sha256()
        with open(file_path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                h.update(chunk)
        return h.hexdigest()