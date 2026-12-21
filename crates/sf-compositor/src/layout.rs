pub const VIEWPORT_W: i32 = 1080;
pub const VIEWPORT_H: i32 = 1920;

#[derive(Debug, Clone, PartialEq)]
pub struct ComponentBox {
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub protected: bool,
    pub contrast_ratio: f32,
}

impl ComponentBox {
    fn overlaps(&self, other: &ComponentBox) -> bool {
        self.x < other.x + other.w
            && self.x + self.w > other.x
            && self.y < other.y + other.h
            && self.y + self.h > other.y
    }
}

/// Validates exact 1080x1920 bounding boxes before rendering pixel #1.
/// Fails closed on: duplicate question_glass_card, overlapping protected boxes,
/// viewport overflow, and contrast scrim < 7.0:1.
pub fn solve_layout(boxes: &[ComponentBox]) -> Result<(), String> {
    let mut question_cards = 0usize;
    for b in boxes {
        if b.id == "sf.quiz.question_glass_card" {
            question_cards += 1;
            if question_cards > 1 {
                return Err("DUPLICATE_SINGLETON: sf.quiz.question_glass_card appears more than once".into());
            }
        }
        if b.w <= 0 || b.h <= 0 || b.x < 0 || b.y < 0 || b.x + b.w > VIEWPORT_W || b.y + b.h > VIEWPORT_H {
            return Err(format!("VIEWPORT_OVERFLOW: component {} out of 1080x1920 bounds", b.id));
        }
        if b.protected && b.contrast_ratio < 7.0 {
            return Err(format!("CONTRAST_BELOW_WCAG_AAA: {} ratio {:.2} < 7.0", b.id, b.contrast_ratio));
        }
    }
    for i in 0..boxes.len() {
        for j in (i + 1)..boxes.len() {
            if boxes[i].protected && boxes[j].protected && boxes[i].overlaps(&boxes[j]) {
                return Err(format!("LAYOUT_OVERLAP: {} overlaps {}", boxes[i].id, boxes[j].id));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn box_ok(id: &str, x: i32, y: i32, w: i32, h: i32, protected: bool) -> ComponentBox {
        ComponentBox { id: id.into(), x, y, w, h, protected, contrast_ratio: 8.5 }
    }

    #[test]
    fn valid_layout_passes() {
        let boxes = vec![
            box_ok("sf.stage.semantic_b2_bg", 0, 0, 1080, 1920, false),
            box_ok("sf.hook.kinetic_stack", 60, 80, 960, 180, true),
            box_ok("sf.quiz.question_glass_card", 60, 300, 960, 340, true),
            box_ok("sf.quiz.option_matrix_4x1", 60, 680, 960, 520, true),
            box_ok("sf.timer.countdown_ring_5s", 460, 1230, 160, 160, true),
            box_ok("sf.payoff.explanation_drawer", 60, 1420, 960, 220, true),
            box_ok("sf.outro.scoreboard_cta", 60, 1660, 760, 160, true),
            box_ok("sf.brand.watermark_lock", 860, 1740, 160, 80, true),
        ];
        assert!(solve_layout(&boxes).is_ok());
    }

    #[test]
    fn duplicate_question_card_fails() {
        let boxes = vec![
            box_ok("sf.quiz.question_glass_card", 60, 100, 960, 200, true),
            box_ok("sf.quiz.question_glass_card", 60, 400, 960, 200, true),
        ];
        assert!(solve_layout(&boxes).unwrap_err().contains("DUPLICATE_SINGLETON"));
    }

    #[test]
    fn overlap_fails() {
        let boxes = vec![
            box_ok("sf.quiz.question_glass_card", 60, 100, 960, 300, true),
            box_ok("sf.quiz.option_matrix_4x1", 60, 350, 960, 300, true),
        ];
        assert!(solve_layout(&boxes).unwrap_err().contains("LAYOUT_OVERLAP"));
    }

    #[test]
    fn overflow_fails() {
        let boxes = vec![box_ok("sf.quiz.question_glass_card", 60, 1800, 960, 300, true)];
        assert!(solve_layout(&boxes).unwrap_err().contains("VIEWPORT_OVERFLOW"));
    }

    #[test]
    fn low_contrast_fails() {
        let mut b = box_ok("sf.quiz.question_glass_card", 60, 100, 960, 200, true);
        b.contrast_ratio = 4.2;
        assert!(solve_layout(&[b]).unwrap_err().contains("CONTRAST_BELOW_WCAG_AAA"));
    }
}
