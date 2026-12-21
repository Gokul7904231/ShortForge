use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Instant;

#[derive(Debug, Clone, Copy)]
pub enum EncoderProfile {
    NvencV1,
    X264FastV1,
}

/// Streams raw RGBA frames directly to FFmpeg stdin (zero disk PNG churn).
pub fn encode_rgba_pipe(
    out_path: &Path,
    width: usize,
    height: usize,
    frames: usize,
    profile: EncoderProfile,
) -> Result<u128, String> {
    let vcodec_args: Vec<&str> = match profile {
        EncoderProfile::NvencV1 => vec!["-c:v", "h264_nvenc", "-preset", "p4"],
        EncoderProfile::X264FastV1 => vec!["-c:v", "libx264", "-preset", "ultrafast"],
    };

    let start = Instant::now();
    let mut cmd = Command::new("ffmpeg");
    cmd.args([
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgba",
        "-s", &format!("{width}x{height}"),
        "-r", "30", "-i", "pipe:0",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
    ])
    .args(vcodec_args)
    .args([
        "-pix_fmt", "yuv420p", "-g", "30", "-keyint_min", "30", "-sc_threshold", "0",
        "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k",
        "-shortest", "-movflags", "+faststart",
    ])
    .arg(out_path)
    .stdin(Stdio::piped())
    .stdout(Stdio::null())
    .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("ffmpeg spawn failed: {e}"))?;
    {
        let stdin = child.stdin.as_mut().ok_or("failed to open ffmpeg stdin")?;
        let mut frame = vec![0u8; width * height * 4];
        for f in 0..frames {
            let r = ((f * 4) % 255) as u8;
            let g = ((f * 7) % 255) as u8;
            for px in frame.chunks_exact_mut(4) {
                px[0] = r;
                px[1] = g;
                px[2] = 180;
                px[3] = 255;
            }
            stdin.write_all(&frame).map_err(|e| format!("pipe write failed: {e}"))?;
        }
    }
    let output = child.wait_with_output().map_err(|e| format!("ffmpeg wait failed: {e}"))?;
    if !output.status.success() {
        return Err(format!("ffmpeg failed: {}", String::from_utf8_lossy(&output.stderr)));
    }
    Ok(start.elapsed().as_millis())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn zero_disk_rgba_pipe_produces_valid_mp4() {
        let dir = std::env::temp_dir().join("sf_compositor_pipe_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let out = dir.join("piped.mp4");

        let ms = encode_rgba_pipe(&out, 1080, 1920, 60, EncoderProfile::X264FastV1)
            .expect("x264_fast_v1 stdin pipe encode should succeed");
        println!("ZERO_DISK_PIPE_ENCODE_MS={ms}");

        let png_count = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("png"))
            .count();
        assert_eq!(png_count, 0, "expected 0 intermediate PNG files");

        let probe = Command::new("ffprobe")
            .args(["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0"])
            .arg(&out)
            .output()
            .expect("ffprobe should succeed");
        let stdout = String::from_utf8_lossy(&probe.stdout);
        assert!(stdout.contains("h264,1080,1920"), "unexpected video stream: {stdout}");
        assert!(stdout.contains("aac"), "missing aac stream: {stdout}");
        let _ = fs::remove_dir_all(&dir);
    }
}
