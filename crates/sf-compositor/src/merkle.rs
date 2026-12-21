use std::collections::HashSet;

#[derive(Debug, Clone)]
pub struct SceneKey {
    pub scene_index: usize,
    pub audio_hash: String,
    pub visual_hash: String,
    pub component_version: String,
    pub layout_ir: String,
    pub shader_hash: String,
    pub encoder_profile: String, // "nvenc_v1" or "x264_fast_v1"
}

/// Deterministic content key using pure-Rust SHA-256 over canonical fields.
pub fn scene_hash(k: &SceneKey) -> String {
    let payload = format!(
        "{}|{}|{}|{}|{}|{}",
        k.audio_hash, k.visual_hash, k.component_version, k.layout_ir, k.shader_hash, k.encoder_profile
    );
    sha256_hex(payload.as_bytes())
}

/// Returns indices of dirty scenes missing from the CAS cache set.
pub fn plan_dirty_shards(scenes: &[SceneKey], cache: &HashSet<String>) -> Vec<usize> {
    scenes
        .iter()
        .filter(|s| !cache.contains(&scene_hash(s)))
        .map(|s| s.scene_index)
        .collect()
}

// Minimal dependency-free FIPS 180-4 SHA-256.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64) * 8;
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(i: usize, profile: &str) -> SceneKey {
        SceneKey {
            scene_index: i,
            audio_hash: format!("a{i}"),
            visual_hash: format!("v{i}"),
            component_version: "quiz.v2@2.0.0".into(),
            layout_ir: "ir-v2".into(),
            shader_hash: "sh-1".into(),
            encoder_profile: profile.into(),
        }
    }

    #[test]
    fn deterministic_hash_profile_separation_and_dirty_plan() {
        let mut scenes: Vec<SceneKey> = (0..6).map(|i| sample(i, "x264_fast_v1")).collect();
        let cache: HashSet<String> = scenes.iter().map(scene_hash).collect();

        // Identical inputs -> 0 dirty shards.
        assert!(plan_dirty_shards(&scenes, &cache).is_empty());

        // Changing EncoderProfile alters hash (prevents mixed SPS/PPS).
        assert_ne!(scene_hash(&sample(0, "x264_fast_v1")), scene_hash(&sample(0, "nvenc_v1")));

        // Editing 1 of 6 scenes marks ONLY that 1 shard dirty.
        scenes[3].audio_hash = "a3-edited".into();
        assert_eq!(plan_dirty_shards(&scenes, &cache), vec![3]);
    }
}
