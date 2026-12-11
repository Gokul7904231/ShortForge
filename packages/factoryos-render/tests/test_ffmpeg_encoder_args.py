from factoryos_render.backends.ffmpeg import FFmpegBackend


def test_video_encode_args_tag_bt709():
    args = FFmpegBackend()._video_encode_args()

    # -colorspace/-color_range reach the H.264 VUI; primaries/transfer only stick
    # through libx264's own colorprim/transfer/colormatrix parameters.
    for flag, expected in (
        ("-colorspace", "bt709"),
        ("-color_range", "tv"),
        ("-x264-params", "colorprim=bt709:transfer=bt709:colormatrix=bt709"),
    ):
        assert flag in args, flag
        assert args[args.index(flag) + 1] == expected, (flag, args)


def test_mp4_mux_args_are_faststart_and_sample_exact():
    args = FFmpegBackend()._mp4_mux_args()

    assert args[args.index("-movflags") + 1] == "+faststart"
    # 1/48000 movie timescale keeps the AAC edit list sample-exact (G11).
    assert args[args.index("-movie_timescale") + 1] == "48000"


def test_audio_filter_pads_to_expected_sample_count():
    cmd: list[str] = []
    FFmpegBackend()._append_audio_inputs(
        cmd,
        audio_tracks=None,
        legacy_audio_path=None,
        legacy_audio_start_seconds=0.0,
        duration_seconds=4.0,
        fps=30,
    )

    # 4.0s at 30fps = 120 frames = 192000 samples at 48 kHz.
    assert "apad=whole_len=192000" in cmd[cmd.index("-af") + 1]
