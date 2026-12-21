use crate::layout::{solve_layout, ComponentBox};

/// Validates shared 8-component registry layouts across Quiz, GK/Facts, and History.
pub fn validate_engine_layout(engine: &str) -> Result<(), String> {
    let boxes = vec![
        ComponentBox { id: "sf.stage.semantic_b2_bg".into(), x: 0, y: 0, w: 1080, h: 1920, protected: false, contrast_ratio: 12.0 },
        ComponentBox { id: "sf.hook.kinetic_stack".into(), x: 60, y: 80, w: 960, h: 180, protected: true, contrast_ratio: 9.0 },
        ComponentBox { id: "sf.quiz.question_glass_card".into(), x: 60, y: 300, w: 960, h: 340, protected: true, contrast_ratio: 8.5 },
        ComponentBox { id: "sf.quiz.option_matrix_4x1".into(), x: 60, y: 680, w: 960, h: 520, protected: true, contrast_ratio: 8.0 },
        ComponentBox { id: "sf.timer.countdown_ring_5s".into(), x: 460, y: 1230, w: 160, h: 160, protected: true, contrast_ratio: 9.0 },
        ComponentBox { id: "sf.payoff.explanation_drawer".into(), x: 60, y: 1420, w: 960, h: 220, protected: true, contrast_ratio: 8.2 },
        ComponentBox { id: "sf.outro.scoreboard_cta".into(), x: 60, y: 1660, w: 760, h: 160, protected: true, contrast_ratio: 8.8 },
        ComponentBox { id: "sf.brand.watermark_lock".into(), x: 860, y: 1740, w: 160, h: 80, protected: true, contrast_ratio: 7.5 },
    ];
    solve_layout(&boxes).map_err(|e| format!("{engine}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiz_gk_history_layouts_pass() {
        for engine in ["Quiz", "GK/Facts", "History"] {
            assert!(validate_engine_layout(engine).is_ok(), "{engine} failed layout validation");
        }
    }
}
