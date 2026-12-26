use eframe::egui::*;
use serde_json::Value;

pub const ORANGE: Color32 = Color32::from_rgb(255, 113, 74);
pub const INK: Color32 = Color32::from_rgb(32, 31, 34);
pub const PAPER: Color32 = Color32::from_rgb(245, 243, 237);
pub const WHITE: Color32 = Color32::from_rgb(255, 254, 250);
pub const LINE: Color32 = Color32::from_rgb(222, 218, 211);
pub fn bold(t: impl Into<String>, size: f32) -> RichText {
    RichText::new(t).font(FontId::new(
        size,
        FontFamily::Name(if size > 32. { "black" } else { "bold" }.into()),
    ))
}
pub fn mono(t: impl Into<String>) -> RichText {
    RichText::new(t).monospace().size(14.)
}
pub fn action(t: &str) -> Button<'static> {
    Button::new(bold(t, 16.).color(INK))
        .fill(ORANGE)
        .stroke(Stroke::NONE)
}
pub fn setup(ctx: &Context) {
    let mut f = FontDefinitions::default();
    for (name, data) in [
        ("regular", include_bytes!("../assets/dm-400.ttf").as_slice()),
        ("bold", include_bytes!("../assets/dm-750.ttf").as_slice()),
        ("black", include_bytes!("../assets/dm-900.ttf").as_slice()),
    ] {
        f.font_data
            .insert(name.into(), FontData::from_static(data).into());
        let mut fonts = f.families[&FontFamily::Proportional].clone();
        fonts.insert(0, name.into());
        f.families.insert(
            if name == "regular" {
                FontFamily::Proportional
            } else {
                FontFamily::Name(name.into())
            },
            fonts,
        );
    }
    ctx.set_fonts(f);
    theme(ctx, false);
}
pub fn theme(ctx: &Context, dark: bool) {
    ctx.set_visuals(if dark {
        Visuals::dark()
    } else {
        Visuals::light()
    });
    ctx.style_mut(|s| {
        s.spacing.item_spacing = vec2(12., 10.);
        s.spacing.button_padding = vec2(14., 9.);
        s.spacing.text_edit_width = 270.;
        s.spacing.interact_size.y = 44.;
        s.text_styles
            .insert(TextStyle::Body, FontId::proportional(16.));
        s.text_styles.insert(
            TextStyle::Button,
            FontId::new(15., FontFamily::Name("bold".into())),
        );
        s.text_styles.insert(
            TextStyle::Heading,
            FontId::new(26., FontFamily::Name("bold".into())),
        );
        let v = &mut s.visuals;
        if dark {
            v.widgets.noninteractive.fg_stroke.color = Color32::from_rgb(218, 215, 209);
            v.widgets.inactive.fg_stroke.color = WHITE;
            v.panel_fill = Color32::from_rgb(17, 18, 21);
            v.extreme_bg_color = Color32::from_rgb(27, 28, 33);
            v.widgets.hovered.bg_stroke = Stroke::new(2_f32, ORANGE);
            v.widgets.active.bg_stroke = v.widgets.hovered.bg_stroke;
            for w in [
                &mut v.widgets.inactive,
                &mut v.widgets.hovered,
                &mut v.widgets.active,
            ] {
                w.corner_radius = 9.into();
            }
            return;
        }
        v.panel_fill = PAPER;
        v.extreme_bg_color = WHITE;
        v.selection.bg_fill = Color32::from_rgb(255, 201, 175);
        v.widgets.noninteractive.bg_stroke = Stroke::new(1_f32, LINE);
        v.widgets.noninteractive.fg_stroke.color = INK;
        v.widgets.noninteractive.bg_fill = PAPER;
        for w in [
            &mut v.widgets.inactive,
            &mut v.widgets.hovered,
            &mut v.widgets.active,
            &mut v.widgets.open,
        ] {
            w.corner_radius = 9.into();
            w.fg_stroke.color = INK;
            w.weak_bg_fill = WHITE;
            w.bg_stroke = Stroke::new(1_f32, LINE);
        }
        v.widgets.hovered.bg_stroke = Stroke::new(2_f32, Color32::from_rgb(164, 55, 20));
        v.widgets.active.bg_stroke = v.widgets.hovered.bg_stroke;
        v.widgets.inactive.bg_stroke = Stroke::new(1_f32, Color32::from_rgb(181, 174, 166));
    });
}
pub fn icon() -> IconData {
    let img = image::load_from_memory(include_bytes!("../assets/mark.png"))
        .unwrap()
        .into_rgba8();
    IconData {
        width: img.width(),
        height: img.height(),
        rgba: img.into_raw(),
    }
}
pub struct Art {
    pub mark: TextureHandle,
    jacket: TextureHandle,
    small: TextureHandle,
    sleeves: [TextureHandle; 4],
}
impl Art {
    pub fn new(ctx: &Context) -> Self {
        let load = |name: &str, data: &[u8]| {
            let image = image::load_from_memory(data).unwrap();
            let limit = ctx.input(|i| i.max_texture_side) as u32;
            let img = if image.width().max(image.height()) > limit {
                image.resize(limit, limit, image::imageops::FilterType::Triangle)
            } else {
                image
            }
            .into_rgba8();
            ctx.load_texture(
                name,
                ColorImage::from_rgba_unmultiplied(
                    [img.width() as usize, img.height() as usize],
                    &img,
                ),
                TextureOptions::LINEAR,
            )
        };
        Self {
            mark: load("mark", include_bytes!("../assets/mark.png")),
            jacket: load("jacket", include_bytes!("../assets/jacket.png")),
            small: load("small", include_bytes!("../assets/small.png")),
            sleeves: [
                load("pressing", include_bytes!("../assets/1.png")),
                load("waves", include_bytes!("../assets/2.png")),
                load("dots", include_bytes!("../assets/3.png")),
                load("sun", include_bytes!("../assets/4.png")),
            ],
        }
    }
    pub fn sleeve(&self, ui: &mut Ui, id: &str, size: f32) {
        let i = match id.chars().last() {
            Some('2' | '7' | 'c' | 'f') => 1,
            Some('3' | '8' | 'd' | '0') => 2,
            Some('4' | '6' | '9' | 'a') => 3,
            _ => 0,
        };
        ui.image((self.sleeves[i].id(), Vec2::splat(size)));
    }
    pub fn jacket(&self, ui: &mut Ui, title: &str, buttons: impl FnOnce(&mut Ui)) {
        let w = ui.available_width();
        let small = w < 680.;
        let h = if small { 165. } else { w * 0.25 };
        let (r, _) = ui.allocate_exact_size(vec2(w, h), Sense::hover());
        ui.add_space(14.);
        let tex = if small { &self.small } else { &self.jacket };
        ui.painter().image(
            tex.id(),
            r,
            Rect::from_min_max(pos2(0., 0.), pos2(1., 1.)),
            Color32::WHITE,
        );
        let pad = if small { 18. } else { w * 0.046 };
        let mut child = ui.new_child(
            UiBuilder::new()
                .max_rect(r.shrink2(vec2(pad, if small { 18. } else { h * 0.14 })))
                .layout(Layout::top_down(Align::Min)),
        );
        let ui = &mut child;
        ui.spacing_mut().item_spacing.y = if small { 8. } else { h * 0.05 };
        let factor = if small { 0.106 } else { 0.083 };
        let size = (factor * w * (9. / title.chars().count() as f32).min(1.)).clamp(25., 86.);
        ui.allocate_ui_with_layout(
            vec2(w * if small { 0.70 } else { 0.48 }, 0.),
            Layout::top_down(Align::Min),
            |ui| {
                ui.add(
                    Label::new(bold(title, size).color(Color32::from_rgb(255, 249, 238)))
                        .truncate(),
                );
            },
        );
        ui.horizontal(|ui| {
            ui.spacing_mut().interact_size.y = if w > 900. { 52. } else { 44. };
            buttons(ui);
        });
    }
}
pub fn sharing(d: &Value) -> &'static str {
    match (d["approvalLink"].as_bool(), d["listenOnlyLink"].as_bool()) {
        (Some(true), Some(true)) => "Approval + listen only",
        (_, Some(true)) => "Listen only",
        (Some(true), _) => "Approval required",
        _ if d["shared"] == true => "Shared",
        (Some(false), Some(false)) => "Private",
        _ if d["shared"] == false => "Private",
        _ => "Sharing unknown",
    }
}
pub fn centered(ui: &mut Ui, content: impl FnOnce(&mut Ui)) {
    let w = ui.available_width();
    let inner = (w - 2. * (w * 0.04).min(40.)).min(1040.);
    ui.vertical_centered(|ui| {
        ui.allocate_ui_with_layout(vec2(inner, 0.), Layout::top_down(Align::Min), |ui| {
            ui.set_width(inner);
            content(ui);
        });
    });
}
pub fn access_label(ui: &mut Ui, label: &str, demo: bool) {
    ui.allocate_ui_with_layout(
        vec2(211., 24.),
        Layout::left_to_right(Align::Center),
        |ui| {
            ui.spacing_mut().item_spacing.x = 9.;
            if demo && label != "Sharing unknown" && label != "Approval + listen only" {
                let (r, _) = ui.allocate_exact_size(Vec2::splat(18.), Sense::hover());
                let p = ui.painter();
                let c = r.center();
                let stroke = Stroke::new(1.45_f32, ui.visuals().text_color());
                if label == "Private" {
                    p.rect_stroke(
                        Rect::from_center_size(c + vec2(0., 3.), vec2(12., 9.)),
                        2,
                        stroke,
                        StrokeKind::Inside,
                    );
                    p.add(Shape::line(
                        (0..=14)
                            .map(|i| {
                                c + vec2(0., -2.)
                                    + Vec2::angled(std::f32::consts::PI * i as f32 / 14.) * -4.
                            })
                            .collect(),
                        stroke,
                    ));
                } else {
                    let axis = vec2(0.707, -0.707);
                    for side in [-1., 1.] {
                        let mid = c + axis * (3.4 * side);
                        let points = (0..=24)
                            .map(|i| {
                                let a = std::f32::consts::TAU * i as f32 / 24.;
                                mid + axis * (a.cos() * 5.) + axis.rot90() * (a.sin() * 3.)
                            })
                            .collect();
                        p.add(Shape::closed_line(points, stroke));
                    }
                }
            }
            ui.add(Label::new(mono(label)).truncate());
        },
    );
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn link_states() {
        for (a, l, label) in [
            (true, true, "Approval + listen only"),
            (false, true, "Listen only"),
            (true, false, "Approval required"),
            (false, false, "Private"),
        ] {
            assert_eq!(
                sharing(&json!({"approvalLink":a,"listenOnlyLink":l})),
                label
            );
        }
        assert_eq!(sharing(&Value::Null), "Sharing unknown");
        assert_eq!(sharing(&json!({"shared":true})), "Shared");
    }
}
